import { ConsentRequiredError, hasDataConsent } from './data-consent';
import { get, update } from './storage';
import type { Backend, ScrobbleEvent } from '../types';

/**
 * HTTP failure a backend adapter raises so the queue can classify it: 429 honours
 * Retry-After, 401/403 mean the credentials are dead and the backend disconnects instead
 * of retrying, everything else follows the backoff ladder.
 */
export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    /** Retry-After in seconds, as sent by the service. */
    public retryAfter?: number,
  ) {
    super(message);
  }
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
  if (typeof settings?.undoWindowSeconds === 'number' && settings.undoWindowSeconds >= 0) {
    return settings.undoWindowSeconds * 1000;
  }
  return DEFAULT_UNDO_WINDOW_MS;
}

/**
 * Set nextAttemptAt on newly queued events to provide an undo window before delivery (CS-078).
 * Returns the applied delay in milliseconds (0 when no delay applies).
 */
export async function delayFirstAttempt(
  events: readonly ScrobbleEvent[],
  delayMs?: number,
): Promise<number> {
  const windowMs = delayMs ?? (await getUndoWindowMs());
  if (windowMs <= 0) return 0;
  const targetIds = new Set(events.filter((e) => e.status === 'queued').map((e) => e.id));
  if (targetIds.size === 0) return 0;

  await update('queue', (current) => {
    return (current ?? []).map((e) => {
      if (targetIds.has(e.id) && e.nextAttemptAt === undefined) {
        return { ...e, nextAttemptAt: Date.now() + windowMs };
      }
      return e;
    });
  });
  return windowMs;
}

/** Append the event to the persistent queue. Storage write first; delivery happens later. */
export async function enqueue(event: ScrobbleEvent): Promise<void> {
  await update('queue', (current) => {
    const list = current ?? [];
    if (list.some((existing) => existing.id === event.id)) return list;
    return [...list, event];
  });
}

/**
 * Cancel a queued event before delivery (CS-078).
 * Removes the event from the queue if no backend has taken it yet.
 * Returns true if cancelled, or false if not found or already taken by a backend.
 */
export async function cancelEvent(id: string): Promise<boolean> {
  let cancelled = false;
  await update('queue', (current) => {
    const queue = current ?? [];
    const event = queue.find((e) => e.id === id);
    if (!event) return queue;

    const alreadyTaken = Object.values(event.delivered).includes('ok');
    if (alreadyTaken) return queue;

    cancelled = true;
    return queue.filter((e) => e.id !== id);
  });

  if (cancelled) {
    await markHistory(id, { status: 'failed', lastError: 'Cancelled by user' });
    return true;
  }

  // Local-only pending events live in history without a queue row; allow cancelling them too.
  await update('history', (current) => {
    const history = current ?? [];
    const target = history.find((e) => e.id === id);
    if (!target || target.status !== 'pending') return history;
    if (Object.values(target.delivered).includes('ok')) return history;
    cancelled = true;
    return history.map((e) =>
      e.id === id ? { ...e, status: 'failed', lastError: 'Cancelled by user' } : e,
    );
  });
  return cancelled;
}

/** Read-only view for UI ("N pending") and tests. */
export async function queuedEvents(): Promise<ScrobbleEvent[]> {
  return (await get('queue')) ?? [];
}

export interface QueueSummary {
  /** waiting for delivery or a retry */
  pending: number;
  /** out of attempts; kept forever, visible so the user can act on it */
  failed: number;
  /** earliest scheduled retry, undefined when nothing is waiting on a clock */
  nextAttemptAt?: number;
}

/**
 * One-line queue health for the popup: the user must be able to see that local history is
 * safe and whether delivery is stuck, without opening the options page.
 */
export function queueSummary(events: readonly ScrobbleEvent[]): QueueSummary {
  const pending = events.filter((event) => event.status === 'queued');
  const due = pending
    .map((event) => event.nextAttemptAt)
    .filter((at): at is number => at !== undefined);
  return {
    pending: pending.length,
    failed: events.filter((event) => event.status === 'failed' && !isCancelledEvent(event)).length,
    nextAttemptAt: due.length > 0 ? Math.min(...due) : undefined,
  };
}

/**
 * Attempt delivery of every due queued event to every candidate backend supporting its kind.
 * Per-backend outcomes live on `event.delivered`, so a backend that already said ok is never
 * re-sent and one slow backend never blocks another. A fully delivered event leaves the
 * queue (history holds its copy); an exhausted event is kept forever as `status: 'failed'`
 *; user history is never dropped (AGENTS.md section 2). The now parameter exists for
 * tests; production calls drain(candidates) without it.
 */
export async function drain(
  candidates: readonly Backend[],
  now: number = Date.now(),
  options?: { force?: boolean },
): Promise<void> {
  const queue = (await get('queue')) ?? [];
  let changed = false;
  const disconnected = new Set<string>();
  const completedIds = new Set<string>();
  const updatedMap = new Map<string, ScrobbleEvent>();
  const historyPatches = new Map<
    string,
    Partial<Pick<ScrobbleEvent, 'status' | 'delivered' | 'lastError'>>
  >();

  for (const original of queue) {
    let event = original;
    if (event.status !== 'queued') {
      continue;
    }
    if (!options?.force && event.nextAttemptAt !== undefined && event.nextAttemptAt > now) {
      continue;
    }

    const supporting = candidates.filter((backend) => backend.supports.includes(event.state.kind));
    let attempted = false;
    let anyFailure = false;
    let scheduledBy429 = false;
    let consentPaused = false;

    for (const backend of supporting) {
      const prior = event.delivered[backend.id];
      if (prior === 'ok' || prior === 'failed') continue;
      if (!(await hasDataConsent(backend.id === 'webhook' ? 'webhook' : 'tracker'))) {
        consentPaused = true;
        continue;
      }
      try {
        await backend.scrobble(event);
        attempted = true;
        event = { ...event, delivered: { ...event.delivered, [backend.id]: 'ok' } };
      } catch (error) {
        if (error instanceof ConsentRequiredError) {
          consentPaused = true;
          continue;
        }
        attempted = true;
        const http = error instanceof HttpError ? error : undefined;
        if (http && (http.status === 401 || http.status === 403)) {
          // Credentials are dead for this backend: stop retrying it entirely. Disconnect
          // once per drain, no matter how many queued events hit the dead token.
          event.delivered[backend.id] = 'failed';
          event.lastError = [http.status, http.message].filter(Boolean).join(' ');
          if (!disconnected.has(backend.id)) {
            disconnected.add(backend.id);
            void backend.disconnect().catch(() => {});
          }
          anyFailure = true;
        } else if (http?.status === 429) {
          // Only this backend is limited; it keeps its slot and waits out Retry-After, but
          // never for less than the regular ladder would have waited (section 8). Use continue
          //; never break; so the remaining backends still get their independent outcomes in
          // this drain pass (fan-out correctness, CS-037).
          const stepSeconds = backoffMinutes(event.attempts + 1) * 60;
          const waitSeconds = Math.max(stepSeconds, http.retryAfter ?? 0);
          event.lastError = `429 ${http.message}`.trim();
          event.nextAttemptAt = now + waitSeconds * 1000;
          scheduledBy429 = true;
          anyFailure = true;
          continue;
        } else {
          event.lastError = error instanceof Error ? error.message : String(error);
          anyFailure = true;
        }
      }
    }

    const allDelivered = supporting.every((backend) => event.delivered[backend.id] === 'ok');

    if (allDelivered && supporting.length > 0) {
      changed = true; // fully delivered: drop from queue, history keeps its copy
      completedIds.add(original.id);
      historyPatches.set(original.id, { status: 'sent', delivered: event.delivered });
      continue;
    }

    // Persist successful destinations even if a different destination is held for consent.
    if (consentPaused && event !== original) {
      historyPatches.set(original.id, { delivered: event.delivered });
    }

    if (attempted && anyFailure) {
      event.attempts = Math.min(MAX_ATTEMPTS, event.attempts + 1);
      if (!scheduledBy429) {
        if (event.attempts >= MAX_ATTEMPTS && !consentPaused) {
          event.status = 'failed';
          historyPatches.set(original.id, { status: 'failed', lastError: event.lastError });
        } else {
          event.nextAttemptAt = now + backoffMinutes(event.attempts) * MINUTE_MS;
        }
      }
      changed = true;
      updatedMap.set(original.id, event);
    } else if (event !== original) {
      changed = true;
      updatedMap.set(original.id, event);
    }
  }

  if (changed) {
    await update('queue', (current) => {
      const queueNow = current ?? [];
      const result: ScrobbleEvent[] = [];
      for (const item of queueNow) {
        if (completedIds.has(item.id)) {
          continue;
        }
        const updated = updatedMap.get(item.id);
        if (updated) {
          result.push(updated);
        } else {
          result.push(item);
        }
      }
      return result;
    });
  }

  if (historyPatches.size > 0) {
    await markHistoryBatch(historyPatches);
  }
}

/**
 * Manually retry a failed event: resets status to 'queued', resets attempts to 0,
 * clears nextAttemptAt and lastError, but leaves delivered intact so backends
 * that already succeeded are never re-sent.
 */
export async function retryEvent(id: string): Promise<boolean> {
  let found = false;
  await update('queue', (current) => {
    const queue = current ?? [];
    const targetEvent = queue.find((e) => e.id === id);
    if (targetEvent) {
      found = true;
      return queue.map((e) => {
        if (e.id !== id) return e;
        const reset: ScrobbleEvent = {
          ...e,
          status: 'queued',
          attempts: 0,
        };
        delete reset.nextAttemptAt;
        delete reset.lastError;
        return reset;
      });
    }
    return queue;
  });

  if (!found) {
    const history = (await get('history')) ?? [];
    const histEvent = history.find((e) => e.id === id);
    if (histEvent) {
      const restored: ScrobbleEvent = {
        ...histEvent,
        status: 'queued',
        attempts: 0,
      };
      delete restored.nextAttemptAt;
      delete restored.lastError;
      await update('queue', (current) => [...(current ?? []), restored]);
      found = true;
    }
  }

  if (found) {
    await markHistory(id, {
      status: 'queued',
      lastError: undefined,
    });
  }

  return found;
}

/**
 * Batch update the local log's copies of events in step with their delivery states in a single
 * atomic update, preventing repeated linear scans and redundant storage writes.
 */
async function markHistoryBatch(
  patches: Map<string, Partial<Pick<ScrobbleEvent, 'status' | 'delivered' | 'lastError'>>>,
): Promise<void> {
  if (patches.size === 0) return;
  await update('history', (current) => {
    const list = current ?? [];
    if (list.length === 0) return list;
    let modified = false;
    const next = list.map((entry) => {
      const patch = patches.get(entry.id);
      if (!patch) return entry;
      modified = true;
      const updated = { ...entry, ...patch };
      if (entry.lastError === 'Cancelled by user' && patch.status === 'failed') {
        updated.lastError = 'Cancelled by user';
      } else if ('lastError' in patch && patch.lastError === undefined) {
        delete updated.lastError;
      }
      return updated;
    });
    return modified ? next : list;
  });
}

/**
 * Keep the local log's copy of an event in step with its delivery state, so the history view
 * shows "Sent" or "Failed" instead of "Queued" forever after the queue has finished with it
 * (section 9: history holds the delivered events).
 */
async function markHistory(
  id: string,
  patch: Partial<Pick<ScrobbleEvent, 'status' | 'delivered' | 'lastError'>>,
): Promise<void> {
  await markHistoryBatch(new Map([[id, patch]]));
}
