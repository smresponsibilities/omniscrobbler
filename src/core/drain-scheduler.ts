import type { Backend } from '../types';

/**
 * One drain round: ask the registry which backends are connected, then hand exactly those
 * to the queue. Called from the 5-minute alarm, the online event, and the popup's
 * "sync now" message — three triggers, one code path (CS-018).
 */
export async function drainWhenOnlineOrAlarm(deps: {
  listConnected: () => Promise<readonly Backend[]>;
  drainQueue: (candidates: readonly Backend[]) => Promise<void>;
}): Promise<void> {
  try {
    const connected = await deps.listConnected();
    await deps.drainQueue(connected);
  } catch {
    // A failed probe or a failing queue write must never crash the worker's scheduler.
  }
}
