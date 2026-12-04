import { logDecision } from './logger';
import type { Backend } from '../types';

/**
 * One drain round: ask the registry which backends are connected, then hand exactly those
 * to the queue. Called from the 5-minute alarm, the online event, and the popup's
 * "sync now" message; three triggers, one code path (CS-018).
 */
export async function drainWhenOnlineOrAlarm(deps: {
  listConnected: () => Promise<readonly Backend[]>;
  drainQueue: (candidates: readonly Backend[]) => Promise<void>;
}): Promise<void> {
  try {
    const connected = await deps.listConnected();
    await deps.drainQueue(connected);
  } catch {
    // Do not log exception payloads: they can contain URLs and credentials.
    await logDecision({
      level: 'warn',
      tag: 'scheduler',
      message: 'Queue drain did not complete; persisted state will be checked on the next run.',
    }).catch(() => {});
  }
}
