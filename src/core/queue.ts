import { isLocalOnlyOccurrence } from './media-identity';
import { applicationLedger, queueProjection, usesLedger } from './ledger/runtime';
import type { Ledger, LedgerJob } from './ledger/ledger';
import { BeforeMediaMutationError, ConsentRequiredError, hasDataConsent } from './data-consent';
import { blocklist, eventBlocked } from './blocklist';
import { confirmationSnapshot } from './confirmation-snapshot';
import { allowedCandidates, loadSitePolicies, SITE_POLICY_KEY } from './site-policy';
import { get, update, withStorageLock } from './storage';
import type { Backend, ScrobbleEvent } from '../types';
import type { CapabilityDestination } from '../backends/destination-contract';
import { executeDestination, type SdkAccount } from '../backends/sdk-executor';
import { validateEndpointUrl } from './net';
import { accountIdentityFor } from './account-identity';
import { legacyConsentFeature } from '../backends/destination-registration';
import { destinationObserver } from './hardening/runtime';
import { emit, type EvidenceSink } from './hardening/evidence';
import { rateLimitScheduler } from './sync/runtime-backoff';
import {
  DestinationUnitConflictError,
  freezeDestinationUnits,
  loadUnitRules,
  projectDestinationUnit,
  requiresUnitReview,
} from './unit-rules';

/**
 * HTTP failure a backend adapter raises so the queue can classify it: 429 honours
 * Retry-After and adapter-explicit authentication failures are classified separately.
 */
export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    /** Retry-After in seconds, as sent by the service. */
    public retryAfter?: number,
    options?: { authFailed?: boolean; retryable?: boolean },
  ) {
    super(message);
    this.authFailed = options?.authFailed === true || status === 401;
    this.retryable = options?.retryable;
  }

  readonly authFailed: boolean;
  readonly retryable?: boolean;
}

/** Minutes between attempts: 1, 2, 4, 8, 16, 32. */
export function backoffMinutes(attempt: number): number {
  return Math.pow(2, attempt - 1);
}

const MAX_ATTEMPTS = 6;
const MINUTE_MS = 60_000;

/**
 * RFC 7231 `Retry-After`: either an integer number of seconds or an HTTP-date. Returns seconds
 * to wait, floored at zero for a date already in the past, or undefined when the header is
 * missing or unparseable; callers then fall back to the regular ladder.
 */
export function parseRetryAfter(
  header: string | null,
  now: number = Date.now(),
): number | undefined {
  if (header === null) return undefined;
  const trimmed = header.trim();
  if (trimmed === '') return undefined;
  const seconds = Number(trimmed);
  if (Number.isFinite(seconds)) return seconds >= 0 ? Math.floor(seconds) : undefined;
  const at = Date.parse(trimmed);
  if (Number.isNaN(at)) return undefined;
  return Math.max(0, Math.ceil((at - now) / 1000));
}

export const DEFAULT_UNDO_WINDOW_MS = 15_000;

/** The marker `cancelEvent` writes so a user cancellation is never mistaken for a failure. */
export const CANCELLED_ERROR = 'Cancelled by user';

/**
 * True when an event was cancelled by the user rather than by exhaustion or a backend error.
 * UI must render these as a quiet void, never as a failure with retry or with "N events gave
 * up" alerts.
 */
export function isCancelledEvent(event: Pick<ScrobbleEvent, 'status' | 'lastError'>): boolean {
  return event.status === 'failed' && event.lastError === CANCELLED_ERROR;
}

export async function getUndoWindowMs(): Promise<number> {
  const settings = (await get('settings')) as { undoWindowSeconds?: number } | undefined;
  if (
    typeof settings?.undoWindowSeconds === 'number' &&
    Number.isFinite(settings.undoWindowSeconds) &&
    settings.undoWindowSeconds >= 0
  ) {
    return settings.undoWindowSeconds * 1000;
  }
  return DEFAULT_UNDO_WINDOW_MS;
}

/** Queue-state operations share a short lock; never hold it during adapter I/O. */
export function withQueueState(action: () => Promise<void>): Promise<void> {
  return withStorageLock('queue-state', action);
}

export function hasTakenDelivery(event: ScrobbleEvent): boolean {
  return Object.values(event.delivered).some(
    (s) => s === 'ok' || s === 'inflight' || s === 'uncertain',
  );
}

export function hasUncertainDelivery(event: ScrobbleEvent): boolean {
  return Object.values(event.delivered).includes('uncertain');
}

const INTERRUPTED = 'Delivery interrupted before confirmation; outcome uncertain';

function settled(value: ScrobbleEvent['delivered'][string]): boolean {
  return value === 'ok' || value === 'failed' || value === 'uncertain';
}

/** Retain the old helper as a deadline reader, not a post-enqueue writer. */
export async function delayFirstAttempt(events: readonly ScrobbleEvent[]): Promise<number> {
  const ids = new Set(events.map((e) => e.id));
  const due = ((await get('queue')) ?? [])
    .filter((e) => ids.has(e.id) && e.status === 'queued')
    .map((e) => e.undoUntil ?? e.nextAttemptAt ?? Date.now());
  return due.length ? Math.max(0, Math.min(...due) - Date.now()) : 0;
}

/** Append with the undo deadline already present before delivery can observe the row. */
export async function enqueue(
  event: ScrobbleEvent,
  delayMs?: number,
  requireHistory = false,
  requireConfirmation = false,
  requirePending = false,
  reviewed?: {
    rejectUnitReview?: boolean;
    snapshot?: string;
    confirmationSnapshot?: string;
    canCommit?: (
      units: ScrobbleEvent['destinationUnits'],
      accounts: Record<string, string>,
    ) => Promise<boolean>;
  },
): Promise<ScrobbleEvent | undefined> {
  if (event.startedOnly || isLocalOnlyOccurrence(event)) return undefined;
  const windowMs = delayMs ?? (await getUndoWindowMs());
  const undoUntil =
    event.undoUntil ?? event.nextAttemptAt ?? (windowMs > 0 ? Date.now() + windowMs : undefined);
  let result: ScrobbleEvent | undefined;
  if (usesLedger()) {
    const ledger = await applicationLedger();
    if (eventBlocked(event, await blocklist())) return undefined;
    if (!event.destinationIds?.length) return undefined;
    const existing = await ledger.getEvent(event.id);
    if (
      (existing && isLocalOnlyOccurrence(existing)) ||
      (requireHistory && !existing) ||
      (requireConfirmation && existing?.status !== 'needs-confirmation') ||
      (requirePending && (existing?.status !== 'pending' || !existing.resolutionPending))
    )
      return undefined;
    const intended = [...event.destinationIds];
    const reviewingCurrentUnit =
      requireConfirmation &&
      existing?.status === 'needs-confirmation' &&
      requiresUnitReview(existing.lastError);
    if (reviewingCurrentUnit && reviewed?.rejectUnitReview) return undefined;
    if (reviewed?.snapshot && !reviewingCurrentUnit) return undefined;
    const rules = await loadUnitRules();
    let destinationUnits: ScrobbleEvent['destinationUnits'];
    try {
      destinationUnits = freezeDestinationUnits(event, rules, reviewingCurrentUnit);
    } catch (error) {
      if (!(error instanceof DestinationUnitConflictError)) throw error;
      if (requirePending && reviewed?.canCommit && !(await reviewed.canCommit(undefined, {})))
        return undefined;
      if (reviewed?.snapshot) return undefined; // A stale approval does not rewrite the review row.
      // Move this version of the occurrence into explicit review, with no runnable jobs.
      const deferred = await ledger.mutate(event.id, (prior) => {
        const row = prior.event;
        if (
          !row ||
          !existing ||
          isLocalOnlyOccurrence(row) ||
          row.startedOnly ||
          isCancelledEvent(row) ||
          row.status !== existing.status ||
          (row.status !== 'pending' && row.status !== 'needs-confirmation') ||
          row.resolutionPending !== existing.resolutionPending ||
          (reviewed?.confirmationSnapshot !== undefined &&
            confirmationSnapshot(row) !== reviewed.confirmationSnapshot) ||
          row.reviewTitle !== event.reviewTitle ||
          row.corrected !== event.corrected ||
          row.state.url !== event.state.url ||
          row.state.rawTitle !== event.state.rawTitle ||
          row.state.kind !== event.state.kind ||
          row.state.season !== event.state.season ||
          row.state.episode !== event.state.episode ||
          prior.jobs.length ||
          prior.receipts.length ||
          prior.archiveReceipts?.length ||
          Object.keys(row.delivered).length
        )
          return null;
        return {
          ...prior,
          event: {
            ...row,
            status: 'needs-confirmation',
            lastError: error.reason,
            resolved: event.resolved,
            resolutionPending: false,
            destinationIds: [...new Set(intended)],
          },
        };
      });
      return deferred ? ledger.getEvent(event.id) : undefined;
    }
    const next = { ...event, destinationUnits, undoUntil, nextAttemptAt: undoUntil };
    const accountIds = await enqueueAccountIds(event.destinationIds);
    if (reviewed?.canCommit && !(await reviewed.canCommit(destinationUnits, accountIds)))
      return undefined;
    if (
      !(await ledger.enqueue(next, Date.now(), {
        requireConfirmation,
        requirePending,
        accountIds,
        forbidUnitReview: reviewed?.rejectUnitReview,
        confirmationSnapshot: reviewed?.confirmationSnapshot,
        ...(reviewingCurrentUnit && existing
          ? {
              unitReview: {
                reason: existing.lastError!,
                season: event.state.season,
                episode: event.state.episode,
                url: event.state.url,
                kind: event.state.kind,
                rawTitle: event.state.rawTitle,
                reviewTitle: event.reviewTitle,
                corrected: event.corrected,
                snapshot: reviewed?.snapshot,
              },
            }
          : {}),
      }))
    )
      return undefined;
    return ledger.getEvent(event.id);
  }
  await withQueueState(async () => {
    const history = ((await get('history')) ?? []).find((entry) => entry.id === event.id);
    if (
      (history && isLocalOnlyOccurrence(history)) ||
      (requireHistory && !history) ||
      (history && isCancelledEvent(history))
    )
      return;
    if (eventBlocked(event, await blocklist())) return;
    if (requireConfirmation && history?.status !== 'needs-confirmation') return;
    if (requirePending && (history?.status !== 'pending' || !history.resolutionPending)) return;
    if (history && (history.status === 'sent' || hasTakenDelivery(history))) return;
    if (reviewed?.canCommit && !(await reviewed.canCommit(event.destinationUnits, {}))) return;
    await update('queue', (current) => {
      const list = current ?? [];
      const existing = list.find((entry) => entry.id === event.id);
      if (existing) {
        result = existing;
        return list;
      }
      result = { ...event, undoUntil, nextAttemptAt: undoUntil };
      return [...list, result];
    });
    if (result) await project(result);
  });
  return result;
}

/** Cancellation is truthful: a claimed, accepted or uncertain write cannot be undone. */
export async function cancelEvent(id: string, displayedBasis?: string): Promise<boolean> {
  if (usesLedger()) return (await applicationLedger()).cancel(id, displayedBasis);
  if (displayedBasis !== undefined) return false;
  let cancelled = false;
  await withQueueState(async () => {
    const event = ((await get('queue')) ?? []).find((e) => e.id === id);
    const history = ((await get('history')) ?? []).find((e) => e.id === id);
    const target = event ?? history;
    if (!target || hasTakenDelivery(target) || (history && hasTakenDelivery(history))) return;
    if (!event && target.status !== 'pending') return;
    // Mark first, so interrupted removal cannot resurrect a cancelled row on restart.
    await update('history', (current) =>
      (current ?? []).map((e) =>
        e.id === id ? { ...e, status: 'failed', lastError: CANCELLED_ERROR } : e,
      ),
    );
    await update('queue', (current) => (current ?? []).filter((e) => e.id !== id));
    cancelled = true;
  });
  return cancelled;
}

export async function queuedEvents(): Promise<ScrobbleEvent[]> {
  if (usesLedger()) return queueProjection(await applicationLedger());
  return (await get('queue')) ?? [];
}

export interface QueueSummary {
  pending: number;
  failed: number;
  uncertain?: number;
  nextAttemptAt?: number;
}

export function queueSummary(events: readonly ScrobbleEvent[]): QueueSummary {
  const pending = events.filter((event) => event.status === 'queued');
  const due = pending
    .map((event) => event.nextAttemptAt)
    .filter((at): at is number => at !== undefined);
  const uncertain = events.filter(hasUncertainDelivery).length;
  return {
    pending: pending.length,
    failed: events.filter((event) => event.status === 'failed' && !isCancelledEvent(event)).length,
    ...(uncertain ? { uncertain } : {}),
    nextAttemptAt: due.length ? Math.min(...due) : undefined,
  };
}

/** Queue is the authority; history is a recoverable projection, never a reason to resend. */
async function project(event: ScrobbleEvent): Promise<void> {
  await update('history', (current) => {
    if (!current) return [];
    return current.map((entry) => {
      if (entry.id !== event.id || isCancelledEvent(entry)) return entry;
      const {
        status,
        delivered,
        backendRetry,
        destinationIds,
        attempts,
        nextAttemptAt,
        lastError,
        undoUntil,
        expandDestinations,
      } = event;
      return {
        ...entry,
        ...(event.resolved ? { resolved: event.resolved } : {}),
        ...(event.resolutionPending !== undefined
          ? { resolutionPending: event.resolutionPending }
          : {}),
        status,
        delivered,
        backendRetry,
        destinationIds,
        attempts,
        nextAttemptAt,
        lastError,
        undoUntil,
        expandDestinations,
      };
    });
  });
}

/** Must run under queue-state lock. Persist first, then project, then remove a sent job. */
async function persist(event: ScrobbleEvent): Promise<void> {
  let exists = false;
  await update('queue', (current) => {
    if (!current?.some((e) => e.id === event.id)) return current ?? [];
    exists = true;
    return current.map((e) => (e.id === event.id ? event : e));
  });
  if (!exists) return;
  await project(event);
  if (event.status === 'sent') {
    await update('queue', (current) => (current ?? []).filter((e) => e.id !== event.id));
  }
}

function summarize(event: ScrobbleEvent, now: number): ScrobbleEvent {
  const ids = event.destinationIds ?? Object.keys(event.delivered);
  const remaining = ids.filter((id) => !settled(event.delivered[id]));
  const retries = event.backendRetry ?? {};
  const attempts = Math.max(0, ...Object.values(retries).map((r) => r.attempts));
  const errors = ids.map((id) => retries[id]?.lastError).filter(Boolean);
  const status =
    ids.length && !remaining.length
      ? ids.every((id) => event.delivered[id] === 'ok')
        ? 'sent'
        : 'failed'
      : 'queued';
  // An unattempted destination is ready now, not delayed by a different destination's clock.
  const due = remaining.map((id) =>
    Math.max(event.undoUntil ?? 0, retries[id]?.nextAttemptAt ?? 0),
  );
  const earliest = due.length ? Math.min(...due) : undefined;
  return {
    ...event,
    status,
    attempts,
    nextAttemptAt: earliest !== undefined && earliest > 0 ? earliest : undefined,
    lastError: errors[0] ?? (hasUncertainDelivery(event) ? INTERRUPTED : undefined),
    // The initial deadline is only an undo gate, not a server throttle.
    undoUntil: event.undoUntil !== undefined && event.undoUntil > now ? event.undoUntil : undefined,
  };
}

/** A nonblocking cross-realm drain lock. Losing the worker releases the Web Lock. */
let draining = false;
export async function drain(
  candidates: readonly Backend[],
  now?: number,
  options?: { force?: boolean },
): Promise<void> {
  const time = () => now ?? Date.now();
  const run = async () =>
    usesLedger()
      ? drainLedger(await applicationLedger(), candidates, time, options?.force === true)
      : drainOwned(candidates, time, options?.force === true);
  if (typeof navigator !== 'undefined' && typeof navigator.locks?.request === 'function') {
    await navigator.locks.request(
      'omni:queue:drain',
      options?.force ? {} : { ifAvailable: true },
      async (lock) => {
        if (lock) await run();
      },
    );
    return;
  }
  if (draining) return;
  draining = true;
  try {
    await run();
  } finally {
    draining = false;
  }
}

/** A partially declared SDK adapter must never fall through to the legacy transport. */
function declaresSdk(backend: Backend): boolean {
  return 'capabilities' in backend || 'boundary' in backend || 'encode' in backend;
}

function sdkAdapter(backend: Backend): CapabilityDestination | undefined {
  const candidate = backend as Partial<CapabilityDestination>;
  const caps = candidate.capabilities;
  const boundary = candidate.boundary;
  if (
    !caps ||
    caps.availability !== 'active' ||
    !['active', 'disabled'].includes(caps.connectionAvailability) ||
    !['tracker', 'webhook'].includes(caps.consentFeature) ||
    !['fixed', 'configured'].includes(caps.endpointKind) ||
    ![
      'none',
      'oauth-device',
      'oauth-redirect',
      'api-token',
      'userkey-digest',
      'secret-url',
      'custom-headers',
    ].includes(caps.authMode) ||
    ![
      'disabled',
      'device-code',
      'oauth-redirect',
      'personal-access-token',
      'instance-oauth',
      'instance-api-token',
      'kosync-userkey',
      'webhook-config',
      'secret-endpoint',
    ].includes(caps.uiAuthKind) ||
    typeof caps.supportsHighWater !== 'boolean' ||
    typeof caps.supportsIdempotencyKey !== 'boolean' ||
    typeof caps.needsResolution !== 'boolean' ||
    typeof caps.selfHosted !== 'boolean' ||
    !Number.isSafeInteger(caps.maxBatchSize) ||
    caps.maxBatchSize < 1 ||
    caps.errorTaxonomy?.preflightNetwork !== 'retry' ||
    caps.errorTaxonomy?.ambiguousMutation !== 'uncertain' ||
    caps.errorTaxonomy?.capacity !== 'paused' ||
    caps.errorTaxonomy?.authentication !== 'paused' ||
    caps.errorTaxonomy?.invalidPayload !== 'failed' ||
    typeof boundary?.deliver !== 'function' ||
    typeof boundary.classifyFailure !== 'function' ||
    (boundary.preflight !== undefined && typeof boundary.preflight !== 'function')
  )
    return undefined;
  return backend as CapabilityDestination;
}

function nonempty(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

/** Canonical credential/config snapshot for legacy adapters until they gain explicit generations.
 * A refresh or config change may conservatively pause these jobs; never rebind them implicitly.
 */
async function accountIdentity(backendId: string): Promise<string | undefined> {
  return accountIdentityFor(await get(`backends:${backendId}`));
}

async function enqueueAccountIds(ids: readonly string[]): Promise<Record<string, string>> {
  const bindings: Array<[string, string]> = [];
  for (const id of new Set(ids)) {
    const accountId = await accountIdentity(id);
    if (accountId) bindings.push([id, accountId]);
  }
  return Object.fromEntries(bindings);
}

async function boundAccountMatches(job: LedgerJob): Promise<boolean> {
  // Unbound legacy jobs retain compatibility only with unmigrated adapters.
  // The SDK gate below always rejects them.
  if (!job.accountId) return true;
  try {
    return (await accountIdentity(job.backendId)) === job.accountId;
  } catch {
    return false;
  }
}

/** Shared local-only account, capability, consent and endpoint gate. No provider I/O. */
export async function destinationAccountPreflight(
  adapter: CapabilityDestination,
  expectedAccountId: string | undefined,
  observer?: EvidenceSink,
): Promise<SdkAccount | undefined> {
  const caps = adapter.capabilities;
  try {
    if (!sdkAdapter(adapter)) {
      await emit(observer, { stage: 'preflight', reason: 'disabled' });
      return undefined;
    }
    if (!(await hasDataConsent(caps.consentFeature))) {
      await emit(observer, { stage: 'preflight', reason: 'consent' });
      return undefined;
    }
    const config = await get(`backends:${adapter.id}`);
    const accountId = await accountIdentityFor(config);
    if (!config || !accountId || expectedAccountId !== accountId) {
      await emit(observer, { stage: 'account', reason: 'generation-mismatch' });
      return undefined;
    }
    const raw =
      caps.endpointKind === 'fixed' ? adapter.fixedEndpoint : (config.url ?? config.instanceUrl);
    if (!nonempty(raw)) return undefined;
    const endpoint = validateEndpointUrl(raw, {
      allowLocalNetwork: caps.endpointKind === 'configured' && config.allowLocalNetwork === true,
    }).href;
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(endpoint));
    const fingerprint = Array.from(new Uint8Array(digest), (byte) =>
      byte.toString(16).padStart(2, '0'),
    ).join('');
    if (
      (config.approvedEndpointFingerprint !== undefined &&
        config.approvedEndpointFingerprint !== fingerprint) ||
      (caps.endpointKind === 'configured' &&
        nonempty(config.accountId) &&
        config.approvedEndpointFingerprint !== fingerprint)
    )
      return undefined;
    if (!(await adapter.isConnected())) {
      await emit(observer, { stage: 'preflight', reason: 'disabled' });
      return undefined;
    }
    const headers = new Headers();
    if (['oauth-device', 'oauth-redirect', 'api-token'].includes(caps.authMode)) {
      const token = config.accessToken ?? config.token;
      if (!nonempty(token)) return undefined;
      headers.set('Authorization', `Bearer ${token}`);
    } else if (caps.authMode === 'userkey-digest') {
      if (!nonempty(config.username) || !nonempty(config.userkey)) return undefined;
      if (!/^[a-f0-9]{32}$/i.test(config.userkey)) return undefined;
      headers.set('x-auth-user', config.username);
      headers.set('x-auth-key', config.userkey);
    } else if (caps.authMode === 'custom-headers' && config.headers !== undefined) {
      if (!config.headers || typeof config.headers !== 'object' || Array.isArray(config.headers))
        return undefined;
      for (const [name, value] of Object.entries(config.headers)) {
        if (typeof value !== 'string' || /^(cookie|host|content-length|proxy-)/i.test(name))
          return undefined;
        headers.set(name, value);
      }
    }
    return {
      accountId,
      endpoint,
      headers: Object.fromEntries(headers.entries()),
      refreshToken: nonempty(config.refreshToken) ? config.refreshToken : undefined,
      allowLocalNetwork: caps.endpointKind === 'configured' && config.allowLocalNetwork === true,
    };
  } catch {
    return undefined;
  }
}

/** Read the approved configuration and enforce the original durable account binding. */
export async function universalPreflight(
  adapter: CapabilityDestination,
  job: LedgerJob,
  event: ScrobbleEvent,
  observer?: EvidenceSink,
): Promise<SdkAccount | undefined> {
  try {
    if (
      !sdkAdapter(adapter) ||
      isLocalOnlyOccurrence(event) ||
      !adapter.supports.includes(event.state.kind) ||
      (adapter.capabilities.needsResolution &&
        (!event.resolved || event.resolved.kind !== event.state.kind)) ||
      eventBlocked(event, await blocklist())
    ) {
      if (adapter.capabilities.needsResolution && !event.resolved)
        await emit(observer, { stage: 'preflight', reason: 'identity' });
      return undefined;
    }
    const account = await destinationAccountPreflight(adapter, job.accountId, observer);
    if (!account || !job.backfill) return account;
    const digest = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(account.endpoint),
    );
    const fingerprint = Array.from(new Uint8Array(digest), (byte) =>
      byte.toString(16).padStart(2, '0'),
    ).join('');
    return fingerprint === job.backfill.endpointFingerprint ? account : undefined;
  } catch {
    return undefined;
  }
}

/** Native delivery owner: only committed claims can cross the adapter boundary. */
async function drainLedger(
  ledger: Ledger,
  candidates: readonly Backend[],
  time: () => number,
  force: boolean,
): Promise<void> {
  // In production the Web Lock is required for orphan ownership across contexts.
  if (
    import.meta.env.MODE !== 'test' &&
    (typeof navigator === 'undefined' || !navigator.locks?.request)
  ) {
    throw new Error('Cross-context delivery lock unavailable');
  }
  let unresolved = new Set<string>();
  for (;;) {
    const abandoned = await ledger.jobPage('inflight', Number.MAX_SAFE_INTEGER);
    if (!abandoned.length) break;
    const failed = new Set<string>();
    for (const job of abandoned) {
      if (!job.claimToken) throw new Error('Invalid inflight ledger claim');
      const key = JSON.stringify([job.eventId, job.backendId, job.claimToken]);
      // A disappeared claim can be a legitimate concurrent deletion. A persistent
      // unrecoverable claim must stop the drain, not spin or allow new dispatches.
      if (unresolved.has(key)) throw new Error('Abandoned delivery recovery made no progress');
      if (!(await ledger.recoverAbandonedClaim(job.eventId, job.backendId, job.claimToken, time())))
        failed.add(key);
    }
    unresolved = failed;
  }
  const disconnected = new Set<string>();
  let after: LedgerJob | undefined;
  for (;;) {
    const jobs = await ledger.jobPage(
      'pending',
      force ? Number.MAX_SAFE_INTEGER : time(),
      100,
      after,
    );
    for (const job of jobs) {
      const observer = destinationObserver(job.eventId, job.backendId);
      const backend = candidates.find((candidate) => candidate.id === job.backendId);
      if (!backend) {
        await observer({ stage: 'preflight', reason: 'disabled' });
        continue;
      }
      const original = await ledger.getEvent(job.eventId);
      let row: ScrobbleEvent | undefined;
      try {
        row = original
          ? projectDestinationUnit(
              job.backfill
                ? { ...original, resolved: job.backfill.resolved, destinationUnits: undefined }
                : original,
              job.backendId,
            )
          : undefined;
      } catch {
        continue;
      }
      if (
        !row ||
        isLocalOnlyOccurrence(row) ||
        !backend.supports.includes(row.state.kind) ||
        eventBlocked(row, await blocklist())
      )
        continue;
      const sdk = declaresSdk(backend) ? sdkAdapter(backend) : undefined;
      if ((declaresSdk(backend) || job.backfill) && !sdk) continue;
      const account = sdk ? await universalPreflight(sdk, job, row, observer) : undefined;
      if (sdk && !account) continue;
      if (!sdk && !(await boundAccountMatches(job))) continue;
      // The old route remains only for adapters not yet migrated in Slice 3.
      if (!sdk && !(await hasDataConsent(legacyConsentFeature(backend.id)))) continue;
      const now = time();
      const scope = job.accountId
        ? { destination: job.backendId, accountId: job.accountId }
        : undefined;
      if (scope && (await (await rateLimitScheduler(time)).blockedUntil(scope)) > now) continue;
      const token = crypto.randomUUID();
      if (!(await ledger.claim(row.id, backend.id, token, now, force, job.accountId))) continue;
      const committed = await ledger.getEvent(row.id);
      if (!committed) continue;
      const claimed = projectDestinationUnit(
        job.backfill
          ? { ...committed, resolved: job.backfill.resolved, destinationUnits: undefined }
          : committed,
        job.backendId,
      );
      if (sdk && account) {
        const outcome = await executeDestination(
          sdk,
          claimed,
          account,
          async () => {
            if (scope && (await (await rateLimitScheduler(time)).blockedUntil(scope)) > time())
              return undefined;
            return universalPreflight(sdk, job, claimed, observer);
          },
          observer,
          async (header) => {
            if (scope) await (await rateLimitScheduler(time)).defer(scope, header);
          },
        );
        const at = time();
        if (outcome.outcome === 'ok') {
          if (await ledger.settle(row.id, sdk.id, token, { outcome: 'ok', outcomeAt: at }))
            await observer({ stage: 'settlement', outcome: 'ok' });
        } else if (
          outcome.outcome === 'paused' ||
          (outcome.outcome === 'retry' && job.attempts + 1 < MAX_ATTEMPTS)
        ) {
          const retryAt = outcome.restoreAttempt
            ? at
            : at + backoffMinutes(job.attempts + 1) * MINUTE_MS;
          if (
            await ledger.settle(row.id, sdk.id, token, {
              outcome: 'retry',
              outcomeAt: at,
              nextAttemptAt: retryAt,
              restoreAttempt: outcome.restoreAttempt,
              lastError: outcome.message,
            })
          ) {
            if (retryAt > at) await observer({ stage: 'backoff', retryAt });
            await observer({ stage: 'settlement', outcome: 'paused' });
          }
        } else {
          const terminal = outcome.outcome === 'uncertain' ? 'uncertain' : 'failed';
          if (
            await ledger.settle(row.id, sdk.id, token, {
              outcome: terminal,
              outcomeAt: at,
              lastError: outcome.message,
            })
          )
            await observer({ stage: 'settlement', outcome: terminal });
        }
        continue;
      }
      if (!(await boundAccountMatches(job))) {
        const at = time();
        await ledger.settle(row.id, backend.id, token, {
          outcome: 'retry',
          outcomeAt: at,
          nextAttemptAt: at,
          restoreAttempt: true,
          lastError: 'Delivery account changed',
        });
        continue;
      }
      let error: unknown;
      let ok = false;
      try {
        if (disconnected.has(backend.id)) throw new HttpError(401, 'Authentication required');
        const {
          backendRetry: _retry,
          destinationIds: _targets,
          expandDestinations: _expand,
          undoUntil: _undo,
          ...payload
        } = claimed;
        const delivered = { ...payload.delivered };
        delete delivered[backend.id];
        await backend.scrobble({ ...payload, delivered });
        ok = true;
      } catch (cause) {
        error = cause;
      }
      const http = error instanceof HttpError ? error : undefined;
      const auth = http?.authFailed === true;
      const at = time();
      if (scope && http?.status === 429 && Number.isFinite(http.retryAfter)) {
        await (await rateLimitScheduler(time)).defer(scope, String(http.retryAfter));
      }
      const attempts = job.attempts + 1;
      if (ok) await ledger.settle(row.id, backend.id, token, { outcome: 'ok', outcomeAt: at });
      else if (error instanceof ConsentRequiredError && error.beforeMutation) {
        await ledger.settle(row.id, backend.id, token, {
          outcome: 'retry',
          outcomeAt: at,
          nextAttemptAt: at,
          restoreAttempt: true,
        });
      } else if (error instanceof ConsentRequiredError) {
        await ledger.settle(row.id, backend.id, token, {
          outcome: 'uncertain',
          outcomeAt: at,
          lastError: INTERRUPTED,
        });
      } else if (
        auth ||
        http?.retryable === false ||
        (http && http.status >= 400 && http.status < 500 && ![403, 408, 429].includes(http.status))
      ) {
        await ledger.settle(row.id, backend.id, token, {
          outcome: 'failed',
          outcomeAt: at,
          lastError: auth ? 'Authentication required' : `HTTP ${http?.status}`,
        });
      } else if (
        error instanceof BeforeMediaMutationError ||
        (http && [403, 429].includes(http.status))
      ) {
        const message = http
          ? `HTTP ${http.status}`
          : 'Preflight request failed before media mutation';
        const wait = Math.max(
          backoffMinutes(attempts) * MINUTE_MS,
          Number.isFinite(http?.retryAfter) ? Math.max(0, http?.retryAfter ?? 0) * 1000 : 0,
        );
        if (attempts >= MAX_ATTEMPTS)
          await ledger.settle(row.id, backend.id, token, {
            outcome: 'failed',
            outcomeAt: at,
            lastError: message,
          });
        else
          await ledger.settle(row.id, backend.id, token, {
            outcome: 'retry',
            outcomeAt: at,
            nextAttemptAt: at + wait,
            lastError: message,
          });
      } else {
        await ledger.settle(row.id, backend.id, token, {
          outcome: 'uncertain',
          outcomeAt: at,
          lastError: INTERRUPTED,
        });
      }
      if (auth && !disconnected.has(backend.id) && (await boundAccountMatches(job))) {
        disconnected.add(backend.id);
        await backend.disconnect().catch(() => {});
      }
    }
    if (jobs.length < 100) break;
    after = jobs.at(-1);
  }
}

async function drainOwned(
  candidates: readonly Backend[],
  time: () => number,
  force: boolean,
): Promise<void> {
  const disconnected = new Set<string>();
  const ids = [...new Set(((await get('queue')) ?? []).map((e) => e.id))];
  const targets = new Map<string, string[]>();
  // Recover every orphan before any network I/O, not only the next eligible event.
  for (const id of ids) {
    const now = time();
    let targetIds: string[] = [];
    await withQueueState(async () => {
      const original = ((await get('queue')) ?? []).find((e) => e.id === id);
      if (!original) return;
      const history = ((await get('history')) ?? []).find((e) => e.id === id);
      if (
        isLocalOnlyOccurrence(original) ||
        (history && (isLocalOnlyOccurrence(history) || isCancelledEvent(history)))
      ) {
        await update('queue', (current) => (current ?? []).filter((e) => e.id !== id));
        return;
      }
      if (original.status === 'sent') {
        await persist(original);
        return;
      }
      const event = structuredClone(original);
      event.backendRetry ??= {};
      // A legacy nextAttemptAt may represent backoff rather than undo. Do not bypass it.
      if (!event.destinationIds || event.expandDestinations) {
        const known = [...(event.destinationIds ?? []), ...Object.keys(event.delivered)];
        const supporting = candidates
          .filter((b) => b.supports.includes(event.state.kind))
          .map((b) => b.id);
        event.destinationIds = [...new Set([...known, ...supporting])];
        event.expandDestinations = undefined;
        if (event.nextAttemptAt !== undefined && event.undoUntil === undefined) {
          for (const backendId of event.destinationIds) {
            if (!settled(event.delivered[backendId])) {
              event.backendRetry[backendId] ??= {
                attempts: event.attempts,
                nextAttemptAt: event.nextAttemptAt,
              };
            }
          }
        }
      }
      let recovered = false;
      for (const backendId of Object.keys(event.delivered)) {
        if (event.delivered[backendId] === 'inflight') {
          recovered = true;
          event.delivered[backendId] = 'uncertain';
          const {
            claimedAt: _claim,
            nextAttemptAt: _due,
            ...retry
          } = event.backendRetry[backendId] ?? { attempts: 1 };
          event.backendRetry[backendId] = { ...retry, lastError: INTERRUPTED, outcomeAt: now };
        }
      }
      if (original.status === 'failed' && !recovered) {
        await project(event);
        return;
      }
      if (!event.destinationIds.length) {
        // No destination yet; do not freeze an empty list or claim success.
        return;
      }
      const current = summarize(event, now);
      await persist(current);
      if (current.status === 'queued') targetIds = current.destinationIds ?? [];
    });

    if (targetIds.length) targets.set(id, targetIds);
  }

  for (const [id, targetIds] of targets) {
    for (const backendId of targetIds) {
      const backend = candidates.find((b) => b.id === backendId);
      // The storage-only compatibility path cannot prove a durable SDK account binding.
      if (!backend || declaresSdk(backend)) continue;
      const now = time();
      const consent = legacyConsentFeature(backendId);
      if (!(await hasDataConsent(consent))) continue;
      let claimed: ScrobbleEvent | undefined;
      await withQueueState(async () => {
        const event = ((await get('queue')) ?? []).find((e) => e.id === id);
        if (!event || event.status !== 'queued' || settled(event.delivered[backendId])) return;
        if (eventBlocked(event, await blocklist())) return;
        // Cancellation may have committed its history marker after the initial scan,
        // even if removing the queue row failed. Never claim a marked event.
        const history = ((await get('history')) ?? []).find((e) => e.id === id);
        if (history && isCancelledEvent(history)) {
          await update('queue', (current) => (current ?? []).filter((e) => e.id !== id));
          return;
        }
        if (event.delivered[backendId] === 'inflight') return;
        if (!force && (event.undoUntil ?? 0) > now) return;
        if ((event.backendRetry?.[backendId]?.nextAttemptAt ?? 0) > now) return;
        if (!backend.supports.includes(event.state.kind)) return;
        if (disconnected.has(backendId)) {
          await persist(
            summarize(
              {
                ...event,
                delivered: { ...event.delivered, [backendId]: 'failed' },
                backendRetry: {
                  ...event.backendRetry,
                  [backendId]: {
                    attempts: 0,
                    lastError: 'Authentication required',
                    outcomeAt: now,
                  },
                },
              },
              now,
            ),
          );
          return;
        }
        const previous = event.backendRetry?.[backendId] ?? { attempts: 0 };
        const next: ScrobbleEvent = {
          ...event,
          undoUntil: undefined,
          delivered: { ...event.delivered, [backendId]: 'inflight' },
          backendRetry: {
            ...event.backendRetry,
            [backendId]: { attempts: previous.attempts + 1, claimedAt: now },
          },
        };
        // Do not mirror an active claim to history before dispatch: queue alone is authoritative.
        await update('queue', (current) => (current ?? []).map((e) => (e.id === id ? next : e)));
        claimed = next;
      });
      if (!claimed) continue;

      let error: unknown;
      let ok = false;
      try {
        // A transport must not receive durable claim metadata (the webhook sends the event).
        const {
          backendRetry: _retry,
          destinationIds: _targets,
          expandDestinations: _expand,
          undoUntil: _undo,
          ...payload
        } = claimed;
        const delivered = { ...payload.delivered };
        delete delivered[backendId];
        await backend.scrobble({ ...payload, delivered });
        ok = true;
      } catch (cause) {
        error = cause;
      }
      const http = error instanceof HttpError ? error : undefined;
      const auth = http?.authFailed === true;
      await withQueueState(async () => {
        const event = ((await get('queue')) ?? []).find((e) => e.id === id);
        if (!event || event.delivered[backendId] !== 'inflight') return;
        const retry = event.backendRetry?.[backendId] ?? { attempts: 1 };
        const delivered = { ...event.delivered };
        const backendRetry = { ...event.backendRetry };
        if (ok) {
          delivered[backendId] = 'ok';
          backendRetry[backendId] = { attempts: 0 };
        } else if (error instanceof ConsentRequiredError && error.beforeMutation) {
          delete delivered[backendId];
          backendRetry[backendId] = { attempts: Math.max(0, retry.attempts - 1) };
        } else if (error instanceof ConsentRequiredError) {
          // The adapter may already have dispatched a mutation before a subsequent consent
          // check failed. Without adapter-provided proof of non-dispatch, retain uncertainty.
          delivered[backendId] = 'uncertain';
          backendRetry[backendId] = { attempts: retry.attempts, lastError: INTERRUPTED };
        } else if (
          auth ||
          http?.retryable === false ||
          (http &&
            http.status >= 400 &&
            http.status < 500 &&
            ![403, 408, 429].includes(http.status))
        ) {
          delivered[backendId] = 'failed';
          backendRetry[backendId] = {
            attempts: retry.attempts,
            lastError: auth ? 'Authentication required' : `HTTP ${http?.status}`,
          };
        } else if (
          error instanceof BeforeMediaMutationError ||
          (http && [403, 429].includes(http.status))
        ) {
          if (retry.attempts >= MAX_ATTEMPTS) delivered[backendId] = 'failed';
          else delete delivered[backendId];
          const wait = Math.max(
            backoffMinutes(retry.attempts) * MINUTE_MS,
            Number.isFinite(http?.retryAfter) ? Math.max(0, http?.retryAfter ?? 0) * 1000 : 0,
          );
          backendRetry[backendId] = {
            attempts: retry.attempts,
            lastError: http
              ? `HTTP ${http.status}`
              : 'Preflight request failed before media mutation',
            ...(delivered[backendId] === 'failed' ? {} : { nextAttemptAt: time() + wait }),
          };
        } else {
          delivered[backendId] = 'uncertain';
          backendRetry[backendId] = { attempts: retry.attempts, lastError: INTERRUPTED };
        }
        if (!(error instanceof ConsentRequiredError && error.beforeMutation)) {
          const outcome = backendRetry[backendId];
          if (outcome) outcome.outcomeAt = time();
        }
        await persist(summarize({ ...event, delivered, backendRetry }, time()));
      });
      if (auth && !disconnected.has(backendId)) {
        disconnected.add(backendId);
        await backend.disconnect().catch(() => {});
      }
    }
  }
}

/** A retry is explicit. Unknown remote outcomes additionally require duplicate-risk confirmation. */
export async function retryEvent(
  id: string,
  options?: { acknowledgeUncertain?: boolean },
): Promise<boolean> {
  let found = false;
  if (usesLedger()) {
    const ledger = await applicationLedger();
    return withStorageLock(SITE_POLICY_KEY, async () => {
      const policies = await loadSitePolicies().catch(() => undefined);
      if (!policies) return false;
      return ledger.mutate(id, (prior) => {
        const row = prior.event;
        if (
          !row ||
          row.startedOnly ||
          isLocalOnlyOccurrence(row) ||
          isCancelledEvent(row) ||
          row.status === 'needs-confirmation' ||
          prior.jobs.length ||
          hasUncertainDelivery(row) ||
          prior.receipts.some(
            (receipt) =>
              receipt.outcome === 'uncertain' || receipt.claimToken?.startsWith('cs-102:'),
          )
        )
          return null;
        const ids = (row.destinationIds ?? Object.keys(row.delivered)).filter(
          (backendId) => row.delivered[backendId] !== 'ok',
        );
        if (
          !ids.length ||
          allowedCandidates(
            row,
            ids.map((id) => ({ id })),
            policies,
          ).length !== ids.length
        )
          return null;
        const delivered = Object.fromEntries(
          Object.entries(row.delivered).filter(([, value]) => value === 'ok'),
        );
        return {
          ...prior,
          receipts: prior.receipts.filter((receipt) => receipt.outcome === 'ok'),
          event: {
            ...row,
            status: 'queued',
            attempts: 0,
            delivered,
            backendRetry: {},
            undoUntil: undefined,
            nextAttemptAt: undefined,
            lastError: undefined,
          },
          jobs: ids.map((backendId) => {
            // A failed receipt is the authority for a retry, not whatever account is connected now.
            const accountId = prior.receipts.find(
              (receipt) => receipt.backendId === backendId && receipt.outcome === 'failed',
            )?.accountId;
            return {
              eventId: id,
              backendId,
              ...(accountId === undefined ? {} : { accountId }),
              status: 'pending',
              attempts: 0,
              nextAttemptAt: 0,
            };
          }),
        };
      });
    });
  }
  await withQueueState(async () => {
    const queue = (await get('queue')) ?? [];
    const history = ((await get('history')) ?? []).find((e) => e.id === id);
    if (history && isCancelledEvent(history)) return;
    const target = queue.find((e) => e.id === id) ?? history;
    if (
      !target ||
      isLocalOnlyOccurrence(target) ||
      target.status === 'needs-confirmation' ||
      isCancelledEvent(target)
    )
      return;
    if (Object.values(target.delivered).includes('inflight')) return;
    if (hasUncertainDelivery(target) && !options?.acknowledgeUncertain) return;
    // A double-click on an already active row cannot reset an in-progress retry schedule.
    if (queue.some((e) => e.id === id && e.status === 'queued')) return;
    const delivered = Object.fromEntries(
      Object.entries(target.delivered).filter(([, value]) => value === 'ok'),
    );
    const restored: ScrobbleEvent = {
      ...target,
      status: 'queued',
      attempts: 0,
      delivered,
      backendRetry: {},
      destinationIds: target.destinationIds ?? Object.keys(target.delivered),
      expandDestinations: true,
      undoUntil: undefined,
      nextAttemptAt: undefined,
      lastError: undefined,
    };
    await update('queue', (current) => [...(current ?? []).filter((e) => e.id !== id), restored]);
    await project(restored);
    found = true;
  });
  return found;
}
