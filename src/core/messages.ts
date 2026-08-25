import { trackHeartbeat } from './tracker';
import { get, update } from './storage';
import type { MediaState, ScrobbleEvent, TrackerSession } from '../types';

/**
 * Apply ARCHITECTURE.md section 11's two-tab rule before the tracker sees a beat: the tab
 * that most recently sent a non-paused heartbeat wins. A paused beat from any other url is
 * dropped so it cannot delete (instead of suspend) the winning session; a playing beat from
 * another url simply becomes a title change, which is exactly what the tracker already does.
 */
function belongsToWinner(state: MediaState, session: TrackerSession | undefined): boolean {
  if (!session) return !state.paused;
  return state.paused ? state.url === session.url : true;
}

export async function handleHeartbeat(state: MediaState): Promise<ScrobbleEvent[]> {
  const session = await get('session');
  // ponytail: extra read per heartbeat to check the two-tab rule; fold into trackHeartbeat
  // if heartbeats ever need batching.
  if (!belongsToWinner(state, session)) return [];

  const event = await trackHeartbeat(state);
  if (!event) return [];

  await update('history', (current) => [...(current ?? []), event]);
  return [event];
}
