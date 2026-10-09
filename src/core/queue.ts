import { get, set, update } from './storage';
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
 * missing or unparseable — callers then fall back to the regular ladder.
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

export async function getUndoWindowMs(): Promise<number> {
  const settings = (await get('settings')) as { undoWindowSeconds?: number } | undefined;
  if (typeof settings?.undoWindowSeconds === 'number' && settings.undoWindowSeconds >= 0) {
    return settings.undoWindowSeconds * 1000;
  }
  return DEFAULT_UNDO_WINDOW_MS;
}

/**
 * Set nextAttemptAt on newly queued events to provide an undo window before delivery (CS-078).
 */
export async function delayFirstAttempt(
  events: readonly ScrobbleEvent[],
  delayMs?: number,
): Promise<void> {
  const windowMs = delayMs ?? (await getUndoWindowMs());
  if (windowMs <= 0) return;
  const targetIds = new Set(events.filter((e) => e.status === 'queued').map((e) => e.id));
  if (targetIds.size === 0) return;

  await update('queue', (current) => {
    return (current ?? []).map((e) => {
      if (targetIds.has(e.id) && e.nextAttemptAt === undefined) {
        return { ...e, nextAttemptAt: Date.now() + windowMs };
      }
      return e;
    });
  });
}

/** Append the event to the persistent queue. Storage write first; delivery happens later. */
export async function enqueue(event: ScrobbleEvent): Promise<void> {
  await update('queue', (current) => [...(current ?? []), event]);
}

/**
 * Cancel a queued event before delivery (CS-078).
 * Removes the event from the queue if no backend has taken it yet.
 * Returns true if cancelled, or false if not found or already taken by a backend.
 */
export async function cancelEvent(id: string): Promise<boolean> {
  const queue = (await get('queue')) ?? [];
  const event = queue.find((e) => e.id === id);
  if (!event) return false;

  const alreadyTaken = Object.values(event.delivered).includes('ok');
  if (alreadyTaken) return false;

  await update('queue', (current) => (current ?? []).filter((e) => e.id !== id));
  await markHistory(id, { status: 'failed', lastError: 'Cancelled by user' });
  return true;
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
    failed: events.filter((event) => event.status === 'failed').length,
    nextAttemptAt: due.length > 0 ? Math.min(...due) : undefined,
  };
}

/**
 * Attempt delivery of every due queued event to every candidate backend supporting its kind.
 * Per-backend outcomes live on `event.delivered`, so a backend that already said ok is never
 * re-sent and one slow backend never blocks another. A fully delivered event leaves the
 * queue (history holds its copy); an exhausted event is kept forever as `status: 'failed'`
 * — user history is never dropped (AGENTS.md section 2). The now parameter exists for
 * tests; production calls drain(candidates) without it.
 */
export async function drain(
  candidates: readonly Backend[],
  now: number = Date.now(),
): Promise<void> {
  const queue = (await get('queue')) ?? [];
  let changed = false;
  const remaining: ScrobbleEvent[] = [];
  const disconnected = new Set<string>();

  for (const original of queue) {
    let event = original;
    if (event.status !== 'queued') {
      remaining.push(event); // failed events are kept, never dropped
      continue;
    }
    if (event.nextAttemptAt !== undefined && event.nextAttemptAt > now) {
      remaining.push(event);
      continue;
    }

    const supporting = candidates.filter((backend) => backend.supports.includes(event.state.kind));
    let attempted = false;
    let anyFailure = false;
    let scheduledBy429 = false;

    for (const backend of supporting) {
      const prior = event.delivered[backend.id];
      if (prior === 'ok' || prior === 'failed') continue;
      attempted = true;
      try {
        await backend.scrobble(event);
        event.delivered[backend.id] = 'ok';
      } catch (error) {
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
          // — never break — so the remaining backends still get their independent outcomes in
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
      await markHistory(original.id, { status: 'sent', delivered: event.delivered });
      continue;
    }

    if (attempted && anyFailure) {
      event.attempts += 1;
      if (!scheduledBy429) {
        if (event.attempts >= MAX_ATTEMPTS) {
          event.status = 'failed';
          await markHistory(original.id, { status: 'failed', lastError: event.lastError });
        } else {
          event.nextAttemptAt = now + backoffMinutes(event.attempts) * MINUTE_MS;
        }
      }
      changed = true;
    } else if (event !== original) {
      changed = true;
    }
    remaining.push(event);
  }

  if (changed) {
    await set('queue', remaining);
  }
}

/**
 * Manually retry a failed event: resets status to 'queued', resets attempts to 0,
 * clears nextAttemptAt and lastError, but leaves delivered intact so backends
 * that already succeeded are never re-sent.
 */
export async function retryEvent(id: string): Promise<boolean> {
  const queue = (await get('queue')) ?? [];
  const history = (await get('history')) ?? [];

  let found = false;
  const targetEvent = queue.find((e) => e.id === id);

  if (targetEvent) {
    targetEvent.status = 'queued';
    targetEvent.attempts = 0;
    delete targetEvent.nextAttemptAt;
    delete targetEvent.lastError;
    await set('queue', queue);
    found = true;
  } else {
    const histEvent = history.find((e) => e.id === id);
    if (histEvent) {
      const restored: ScrobbleEvent = {
        ...histEvent,
        status: 'queued',
        attempts: 0,
      };
      delete restored.nextAttemptAt;
      delete restored.lastError;
      await set('queue', [...queue, restored]);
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
 * Keep the local log's copy of an event in step with its delivery state, so the history view
 * shows "Sent" or "Failed" instead of "Queued" forever after the queue has finished with it
 * (section 9: history holds the delivered events).
 */
async function markHistory(
  id: string,
  patch: Partial<Pick<ScrobbleEvent, 'status' | 'delivered' | 'lastError'>>,
): Promise<void> {
  const history = (await get('history')) ?? [];
  // Read first so a queue event with no history copy (an imported or seeded one) does not
  // write the whole array back unchanged and wake every listener on the options page.
  if (!history.some((entry) => entry.id === id)) return;
  await update('history', (current) =>
    (current ?? []).map((entry) => {
      if (entry.id !== id) return entry;
      const updated = { ...entry, ...patch };
      if ('lastError' in patch && patch.lastError === undefined) {
        delete updated.lastError;
      }
      return updated;
    }),
  );
}
