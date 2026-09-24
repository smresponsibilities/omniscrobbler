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

/** Append the event to the persistent queue. Storage write first; delivery happens later. */
export async function enqueue(event: ScrobbleEvent): Promise<void> {
  await update('queue', (current) => [...(current ?? []), event]);
}

/** Read-only view for UI ("N pending") and tests. */
export async function queuedEvents(): Promise<ScrobbleEvent[]> {
  return (await get('queue')) ?? [];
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
          // Only this backend is limited; it keeps its slot and waits out Retry-After.
          // Use continue — never break — so the remaining backends still get their
          // independent outcomes in this drain pass (fan-out correctness, CS-037).
          event.lastError = `429 ${http.message}`.trim();
          event.nextAttemptAt = now + Math.max(1, http.retryAfter ?? backoffMinutes(1)) * 1000;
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
      continue;
    }

    if (attempted && anyFailure) {
      event.attempts += 1;
      if (!scheduledBy429) {
        if (event.attempts >= MAX_ATTEMPTS) {
          event.status = 'failed';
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
