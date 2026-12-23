import { accountIdentityFor } from './account-identity';
import { hasDataConsent } from './data-consent';
import { HttpError } from './queue';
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
  const settings = await get('settings');
  const eligible = candidates.filter(
    (backend) =>
      supportsNowPlaying(backend) &&
      backend.supports.includes(state.kind) &&
      nowPlayingOptIn(settings, backend.id),
  );
  if (!eligible.length) return [];

  const connected: Backend[] = [];
  for (const backend of eligible) {
    if (await backend.isConnected().catch(() => false)) connected.push(backend);
  }
  if (!connected.length) return [];

  const existing = bookFrom(await get(NOW_PLAYING_KEY))[occurrenceId];
  let resolved = existing?.resolved;
  if (!resolved) {
    if (phase !== 'start') return [];
    const base: ScrobbleEvent = {
      id: occurrenceId,
      state,
      status: 'pending',
      attempts: 0,
      delivered: {},
      createdAt: now(),
    };
    try {
      const outcome = deps.resolve
        ? await deps.resolve(base, candidates)
        : await resolveEvent(base, { candidates, requirePending: true });
      resolved = outcome.resolved;
    } catch {
      return [];
    }
    if (!resolved) return [];
  }

  const dispatch: Array<{ backend: Backend; accountId: string; progress: number }> = [];
  try {
    await withStorageLock(NOW_PLAYING_KEY, async () => {
      const book = bookFrom(await get(NOW_PLAYING_KEY));
      const record: NowPlayingOccurrence = book[occurrenceId] ?? {
        occurrenceId,
        destinations: {},
        updatedAt: now(),
      };
      if (!record.resolved) record.resolved = resolved;
      for (const backend of connected) {
        if (!hasUsableId(backend, resolved!)) continue;
        const current = record.destinations[backend.id];
        // One call per phase per occurrence; a stop is terminal for that destination.
        if (current && (current.phase === phase || current.phase === 'stop')) continue;
        if (phase !== 'start' && !current) continue;
        const config = (await get(`backends:${backend.id}`)) as Record<string, unknown> | undefined;
        const accountId = await accountIdentityFor(config);
        // Account switches never redirect an existing occurrence to another account.
        if (!accountId || (current && current.accountId !== accountId)) continue;
        const progress = nowPlayingProgress(phase, state.progress);
        record.destinations[backend.id] = {
          phase,
          outcome: 'pending',
          accountId,
          progress,
          at: now(),
        };
        dispatch.push({ backend, accountId, progress });
      }
      if (dispatch.length || !book[occurrenceId]) {
        record.updatedAt = now();
        book[occurrenceId] = record;
      }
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
      state: { ...state, progress: item.progress / 100 },
      resolved,
      status: 'pending',
      attempts: 0,
      delivered: {},
      createdAt: now(),
    };
    let outcome: NowPlayingOutcome = 'uncertain';
    try {
      const caps = (item.backend as Partial<CapabilityDestination>).capabilities;
      if (!caps || (await hasDataConsent(caps.consentFeature))) {
        await item.backend.nowPlaying!(event, phase);
        outcome = 'accepted';
      }
    } catch (error) {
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
    const attemptedReceipt: NowPlayingReceipt = {
      phase,
      outcome,
      accountId: item.accountId,
      progress: item.progress,
      at: now(),
    };
    attempted.push(attemptedReceipt);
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
          current.accountId !== item.accountId
        ) {
          return;
        }
        record.destinations[item.backend.id] = { ...current, ...attemptedReceipt };
        record.updatedAt = now();
        await set(NOW_PLAYING_KEY, prune(book));
      });
    } catch {
      // The pending receipt survives and is read as uncertain; never retried.
    }
  }
  return attempted;
}
