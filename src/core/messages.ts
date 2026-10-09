import { trackHeartbeat } from './tracker';
import { appendHistory } from './history';
import { enqueue } from './queue';
import { resolveEvent } from './resolver';
import { connectedBackends } from '../backends';
import { blocklist, isBlocked } from './blocklist';
import { get } from './storage';
import { logDecision } from './logger';
import type { Backend, MediaState, ScrobbleEvent, TrackerSession } from '../types';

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

export interface HeartbeatDeps {
  /**
   * Connected backends in registry order. Production reads the registry; tests inject fakes so
   * the whole pipeline can be exercised without a network.
   */
  candidates?: readonly Backend[];
}

/**
 * One heartbeat, end to end: tracker decides whether it is a scrobble, the resolver names it,
 * and the result is recorded — the queue when it can be delivered, the local log when it cannot.
 *
 * Delivery is never on the path that records the event (AGENTS.md section 2): a resolved event
 * is written to `history` and appended to the durable `queue` here, and only the queue's own
 * drain talks to a service. With nothing connected, or when only a delivery-only backend is,
 * the event is still a complete local-history entry.
 */
export async function handleHeartbeat(
  state: MediaState,
  deps: HeartbeatDeps = {},
): Promise<ScrobbleEvent[]> {
  const session = await get('session');
  // ponytail: extra read per heartbeat to check the two-tab rule; fold into trackHeartbeat
  // if heartbeats ever need batching.
  if (!belongsToWinner(state, session)) return [];

  // The user's blocklist (Pano Scrobbler's block feature, CS-071) runs before the tracker, so a
  // blocked page never opens a session in the first place.
  // ponytail: one more settings read per heartbeat; fold it into the session read if heartbeats
  // ever need batching.
  if (isBlocked(state, await blocklist())) return [];

  const event = await trackHeartbeat(state);
  if (!event) return [];

  const candidates = deps.candidates ?? (await connectedBackends());
  const resolution = await resolveEvent(event, { candidates });

  // The user already said this page is not media; nothing is recorded, ever.
  if (resolution.notMedia) return [];

  // `resolveEvent` wrote the one confirmation record itself, keyed by event id so a retry
  // cannot duplicate it. Nothing is sent until the user picks a title in the popup.
  if (resolution.needsConfirmation) return [event];

  const supporting = candidates.filter((backend) => backend.supports.includes(state.kind));
  // A destination that takes the event as it stands (the webhook) can be delivered without a
  // resolved title; every other adapter needs ids, so an unresolvable title stays local.
  const deliveryOnly =
    supporting.length > 0 && supporting.every((backend) => backend.needsResolution === false);

  if (!resolution.resolved && !deliveryOnly) {
    void logDecision({
      level: 'info',
      tag: 'pipeline',
      message: `Unresolved scrobble logged locally: ${event.state.rawTitle}`,
      details: { id: event.id, connectorId: event.state.connectorId },
      url: event.state.url,
    });
    await appendHistory(event);
    return [event];
  }

  const queued: ScrobbleEvent = {
    ...event,
    ...(resolution.resolved ? { resolved: resolution.resolved } : {}),
    status: 'queued',
  };
  void logDecision({
    level: 'info',
    tag: 'pipeline',
    message: `Scrobble queued for delivery: ${queued.resolved?.title ?? event.state.rawTitle}`,
    details: { id: event.id, connectorId: event.state.connectorId },
    url: event.state.url,
  });
  await appendHistory(queued);
  await enqueue(queued);
  return [queued];
}
