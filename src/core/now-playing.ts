import { accountIdentityFor, NowPlayingNotSent } from './account-identity';
import { hasDataConsent } from './data-consent';
import { HttpError, isCancelledEvent } from './queue';
import { blocklist, eventBlocked } from './blocklist';
import { isLocalOnlyOccurrence } from './media-identity';
import { siteCandidates } from './site-policy';
import { hasUsableId, resolveEvent } from './resolver';
import { get, set, update, withStorageLock } from './storage';
import { registry } from '../backends';
import type { CapabilityDestination } from '../backends/destination-contract';
import type {
  Backend,
  NowPlayingPhase,
  NowPlayingTransition,
  ResolvedMedia,
  ScrobbleEvent,
} from '../types';

export const NOW_PLAYING_KEY = 'now-playing';
const MAX_OCCURRENCES = 100;

export type NowPlayingOutcome = 'pending' | 'accepted' | 'rejected' | 'uncertain';

export interface NowPlayingReceipt {
  phase: NowPlayingPhase;
  outcome: NowPlayingOutcome;
  accountId: string;
  /** The exact percentage sent to the provider (a stop never exceeds 79). */
  progress: number;
  at: number;
}

export interface NowPlayingOccurrence {
  occurrenceId: string;
  resolved?: ResolvedMedia;
  destinations: Record<string, NowPlayingReceipt>;
  updatedAt: number;
}

type NowPlayingBook = Record<string, NowPlayingOccurrence>;

export interface NowPlayingDeps {
  candidates?: readonly Backend[];
  now?: () => number;
  sourceAllowed?: (url: string) => Promise<boolean>;
  capturedOccurrence?: (id: string) => Promise<ScrobbleEvent | undefined>;
  resolve?: (
    event: ScrobbleEvent,
    candidates: readonly Backend[],
  ) => Promise<{ resolved?: ResolvedMedia }>;
}

/**
 * Provider now playing is opt-in per destination: absent or false sends nothing.
 * The completion-only delivery path stays the default and the sole history write.
 */
export function nowPlayingOptIn(settings: unknown, id: string): boolean {
  const raw = (settings as { nowPlaying?: unknown } | undefined)?.nowPlaying;
  return (
    raw !== null &&
    typeof raw === 'object' &&
    !Array.isArray(raw) &&
    (raw as Record<string, unknown>)[id] === true
  );
}

export async function setNowPlaying(id: string, enabled: boolean): Promise<void> {
  if (!/^[a-z][a-z0-9-]{0,63}$/.test(id)) throw new Error('Invalid destination');
  await update('settings', (current) => ({
    ...current,
    nowPlaying: { ...current?.nowPlaying, [id]: enabled },
  }));
}

/** A stop must stay below the provider history threshold; completion owns history. */
export function nowPlayingProgress(phase: NowPlayingPhase, progress: number): number {
  const measured = Math.round(
    Math.min(1, Math.max(0, Number.isFinite(progress) ? progress : 0)) * 100,
  );
  return phase === 'stop' ? Math.min(measured, 79) : measured;
}

function supportsNowPlaying(backend: Backend): boolean {
  return (
    typeof backend.nowPlaying === 'function' &&
    (backend as Partial<CapabilityDestination>).capabilities?.supportsNowPlaying === true
  );
}

function validResolved(value: unknown): value is ResolvedMedia {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    typeof (value as ResolvedMedia).title === 'string' &&
    (value as ResolvedMedia).ids !== null &&
    typeof (value as ResolvedMedia).ids === 'object'
  );
}

function bookFrom(raw: unknown): NowPlayingBook {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const book: NowPlayingBook = {};
  for (const value of Object.values(raw as Record<string, unknown>)) {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) continue;
    const row = value as Partial<NowPlayingOccurrence>;
    if (typeof row.occurrenceId !== 'string' || !row.occurrenceId) continue;
    const destinations: Record<string, NowPlayingReceipt> = {};
    if (
      row.destinations !== null &&
      typeof row.destinations === 'object' &&
      !Array.isArray(row.destinations)
    ) {
      for (const [backendId, rawReceipt] of Object.entries(
        row.destinations as Record<string, unknown>,
      )) {
        if (rawReceipt === null || typeof rawReceipt !== 'object' || Array.isArray(rawReceipt))
          continue;
        const receipt = rawReceipt as Partial<NowPlayingReceipt>;
        if (
          !['start', 'pause', 'stop'].includes(receipt.phase as string) ||
          !['pending', 'accepted', 'rejected', 'uncertain'].includes(receipt.outcome as string) ||
          typeof receipt.accountId !== 'string' ||
          !receipt.accountId ||
          typeof receipt.progress !== 'number' ||
          !Number.isFinite(receipt.progress) ||
          !Number.isSafeInteger(receipt.at)
        )
          continue;
        destinations[backendId] = {
          phase: receipt.phase as NowPlayingPhase,
          // A pending claim left by a stopped worker is uncertain, never retried.
          outcome:
            receipt.outcome === 'pending' ? 'uncertain' : (receipt.outcome as NowPlayingOutcome),
          accountId: receipt.accountId,
          progress: receipt.progress,
          at: receipt.at!,
        };
      }
    }
    book[row.occurrenceId] = {
      occurrenceId: row.occurrenceId,
      ...(validResolved(row.resolved) ? { resolved: row.resolved } : {}),
      destinations,
      updatedAt: Number.isSafeInteger(row.updatedAt) ? row.updatedAt! : 0,
    };
  }
  return book;
}

function prune(book: NowPlayingBook): NowPlayingBook {
  const ids = Object.keys(book);
  if (ids.length <= MAX_OCCURRENCES) return book;
  ids.sort((left, right) => book[left]!.updatedAt - book[right]!.updatedAt);
  for (const id of ids.slice(0, ids.length - MAX_OCCURRENCES)) delete book[id];
  return book;
}

/**
 * Publish one explicit now-playing transition for the occurrence that owns it.
 * Receipts are durable before dispatch; a repeated phase is never resent, and an
 * uncertain or interrupted attempt is never replayed. Returns the attempted receipts.
 */
export async function observeNowPlaying(
  transition: NowPlayingTransition,
  deps: NowPlayingDeps = {},
): Promise<NowPlayingReceipt[]> {
  const now = deps.now ?? Date.now;
  const candidates = deps.candidates ?? registry;
  const { occurrenceId, phase, state } = transition;
  if (
    typeof occurrenceId !== 'string' ||
    !occurrenceId ||
    !['start', 'pause', 'stop'].includes(phase) ||
    !state ||
    typeof state.rawTitle !== 'string' ||
    !state.rawTitle.trim()
  ) {
    return [];
  }
  return withStorageLock('now-playing-occurrence:' + occurrenceId, () =>
    publish(transition, candidates, now, deps),
  );
}

async function publish(
  { occurrenceId, phase, state }: NowPlayingTransition,
  candidates: readonly Backend[],
  now: () => number,
  deps: NowPlayingDeps,
): Promise<NowPlayingReceipt[]> {
  const base: ScrobbleEvent = {
    id: occurrenceId,
    state,
    status: 'pending',
    attempts: 0,
    delivered: {},
    createdAt: now(),
  };
  async function scopeFor(destinations: readonly Backend[]): Promise<Backend[]> {
    try {
      if (deps.sourceAllowed && !(await deps.sourceAllowed(state.url))) return [];
      const current = deps.capturedOccurrence ? await deps.capturedOccurrence(occurrenceId) : base;
      if (
        !current ||
        isCancelledEvent(current) ||
        isLocalOnlyOccurrence(current) ||
        current.localReread ||
        current.alternateRelease ||
        current.releaseReview === 'unreviewed' ||
        current.releaseReview === 'kept-local' ||
        current.state.url !== state.url ||
        current.state.connectorId !== state.connectorId ||
        current.state.kind !== state.kind ||
        current.state.rawTitle !== state.rawTitle ||
        current.state.season !== state.season ||
        current.state.episode !== state.episode ||
        eventBlocked(current, await blocklist())
      )
        return [];
      const settings = await get('settings');
      const allowed = await siteCandidates(
        current,
        destinations.filter((backend) => nowPlayingOptIn(settings, backend.id)),
      );
      const withConsent: Backend[] = [];
      for (const backend of allowed) {
        const feature = (backend as Partial<CapabilityDestination>).capabilities?.consentFeature;
        if (feature && (await hasDataConsent(feature))) withConsent.push(backend);
      }
      return withConsent;
    } catch {
      return [];
    }
  }
  const eligible = await scopeFor(
    candidates.filter(
      (backend) => supportsNowPlaying(backend) && backend.supports.includes(state.kind),
    ),
  );
  if (!eligible.length) return [];

  const connected: Backend[] = [];
  const accounts = new Map<string, string>();
  async function accountFor(backend: Backend) {
    return accountIdentityFor(
      (await get(`backends:${backend.id}`)) as Record<string, unknown> | undefined,
    );
  }
  for (const backend of eligible) {
    const accountId = await accountFor(backend);
    if (
      accountId &&
      (await backend.isConnected().catch(() => false)) &&
      (await accountFor(backend)) === accountId
    ) {
      connected.push(backend);
      accounts.set(backend.id, accountId);
    }
  }
  if (!connected.length) return [];
  async function stillAllowed(backends: readonly Backend[]) {
    const scoped = await scopeFor(backends);
    if (scoped.length !== backends.length) return false;
    for (const backend of scoped) {
      if ((await accountFor(backend)) !== accounts.get(backend.id)) return false;
    }
    return true;
  }
  if (!(await stillAllowed(connected))) return [];

  const existing = bookFrom(await get(NOW_PLAYING_KEY))[occurrenceId];
  let resolved = existing?.resolved;
  if (!resolved) {
    if (phase !== 'start') return [];
    try {
      const outcome = deps.resolve
        ? await deps.resolve(base, connected)
        : await resolveEvent(base, {
            candidates: connected,
            requirePending: true,
            // Now playing did not authorize another provider or optional AI ranking.
            rank: async () => undefined,
            allowLookup: stillAllowed,
            lookupAuthorization: (backend) => ({
              accountId: accounts.get(backend.id)!,
              stillAllowed: () => stillAllowed([backend]),
            }),
          });
      resolved = outcome.resolved;
    } catch {
      return [];
    }
    if (!resolved) return [];
  }

  const dispatch: Array<{
    backend: Backend;
    claim: NowPlayingReceipt;
    previous?: NowPlayingReceipt;
  }> = [];
  try {
    await withStorageLock(NOW_PLAYING_KEY, async () => {
      const book = bookFrom(await get(NOW_PLAYING_KEY));
      const record: NowPlayingOccurrence = book[occurrenceId] ?? {
        occurrenceId,
        destinations: {},
        updatedAt: now(),
      };
      if (!(await stillAllowed(connected))) return;
      if (!record.resolved) record.resolved = resolved;
      for (const backend of connected) {
        if (!hasUsableId(backend, resolved!)) continue;
        const current = record.destinations[backend.id];
        // One call per phase per occurrence; a stop is terminal for that destination.
        if (current && (current.phase === phase || current.phase === 'stop')) continue;
        if (phase !== 'start' && !current) continue;
        const accountId = accounts.get(backend.id);
        // Account switches never redirect an existing occurrence to another account.
        if (!accountId || (current && current.accountId !== accountId)) continue;
        const progress = nowPlayingProgress(phase, state.progress);
        const claim: NowPlayingReceipt = {
          phase,
          outcome: 'pending',
          accountId,
          progress,
          at: now(),
        };
        record.destinations[backend.id] = claim;
        dispatch.push({ backend, claim, previous: current });
      }
      if (!dispatch.length) return;
      record.updatedAt = now();
      book[occurrenceId] = record;
      await set(NOW_PLAYING_KEY, prune(book));
    });
  } catch {
    // No durable pending receipt means no un-tracked provider call.
    return [];
  }

  const attempted: NowPlayingReceipt[] = [];
  for (const item of dispatch) {
    const event: ScrobbleEvent = {
      id: occurrenceId,
      state: { ...state, progress: item.claim.progress / 100 },
      resolved,
      status: 'pending',
      attempts: 0,
      delivered: {},
      createdAt: now(),
    };
    let outcome: NowPlayingOutcome | undefined = 'uncertain';
    try {
      const authorized = () => stillAllowed([item.backend]);
      if (!(await authorized())) throw new NowPlayingNotSent();
      await item.backend.nowPlaying!(event, phase, {
        accountId: item.claim.accountId,
        stillAllowed: authorized,
      });
      outcome = 'accepted';
    } catch (error) {
      if (error instanceof NowPlayingNotSent) outcome = undefined;
      const http = error instanceof HttpError ? error : undefined;
      if (
        http &&
        http.status >= 400 &&
        http.status < 500 &&
        ![401, 403, 408, 429].includes(http.status)
      ) {
        outcome = 'rejected';
      }
    }
    const attemptedReceipt = outcome ? { ...item.claim, outcome, at: now() } : undefined;
    if (attemptedReceipt) attempted.push(attemptedReceipt);
    try {
      await withStorageLock(NOW_PLAYING_KEY, async () => {
        const book = bookFrom(await get(NOW_PLAYING_KEY));
        const record = book[occurrenceId];
        const current = record?.destinations[item.backend.id];
        if (
          !record ||
          !current ||
          current.phase !== phase ||
          (current.outcome !== 'pending' && current.outcome !== 'uncertain') ||
          current.accountId !== item.claim.accountId ||
          current.at !== item.claim.at
        ) {
          return;
        }
        if (attemptedReceipt) record.destinations[item.backend.id] = attemptedReceipt;
        else if (item.previous) record.destinations[item.backend.id] = item.previous;
        else delete record.destinations[item.backend.id];
        if (!Object.keys(record.destinations).length) delete book[occurrenceId];
        else record.updatedAt = now();
        await set(NOW_PLAYING_KEY, prune(book));
      });
    } catch {
      // The pending receipt survives and is read as uncertain; never retried.
    }
  }
  return attempted;
}
