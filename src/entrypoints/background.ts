import { purgeCommunityRepository } from '../core/community-connector-repository';
import { logRegisteredSites, reconcileSiteRegistrations } from '../core/site-registration';
import { handleHeartbeat } from '../core/messages';
import { connectedBackends } from '../backends';
import { cancelEvent, delayFirstAttempt, drain } from '../core/queue';
import { drainWhenOnlineOrAlarm } from '../core/drain-scheduler';
import type { MediaState } from '../types';

const DRAIN_ALARM = 'queue-drain';

/** Three triggers, one code path (CS-018). */
function drainQueue(force = false): Promise<void> {
  return drainWhenOnlineOrAlarm({
    listConnected: () => connectedBackends(),
    drainQueue: (candidates) => drain(candidates, Date.now(), force ? { force: true } : undefined),
  });
}

export default defineBackground(() => {
  const purgeLegacyFeed = () => {
    void purgeCommunityRepository().catch(() =>
      console.warn('Unable to purge legacy community feed cache.'),
    );
  };
  purgeLegacyFeed();
  // Startup probe + restore: Chrome wipes dynamic content scripts on extension reload/update
  // while keeping granted host permissions. Reconcile on every worker start, install, and startup.
  void reconcileSiteRegistrations().then(() => logRegisteredSites());
  browser.runtime.onInstalled?.addListener(() => {
    purgeLegacyFeed();
    void reconcileSiteRegistrations();
  });
  browser.runtime.onStartup?.addListener(() => {
    purgeLegacyFeed();
    void reconcileSiteRegistrations();
  });

  // Top-level alarm registration so it survives MV3 restarts. The alarm itself is what
  // wakes this worker every five minutes even after it has been killed.
  void browser.alarms.create(DRAIN_ALARM, { periodInMinutes: 5 });
  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === DRAIN_ALARM) void drainQueue();
  });

  // Back online: drain immediately instead of waiting for the next alarm tick.
  self.addEventListener('online', () => void drainQueue());

  // Registered at the top level of the worker so the listener exists before any async
  // work and survives MV3 restarts (CS-010).
  browser.runtime.onMessage.addListener((message: unknown): Promise<unknown> | undefined => {
    if (typeof message !== 'object' || message === null) return undefined;
    const type = (message as { type?: string }).type;
    if (type === 'heartbeat') {
      return handleHeartbeat((message as { state: MediaState }).state).then(async (events) => {
        // A freshly queued event is delayed by an undo window (CS-078) before drain.
        if (events.some((event) => event.status === 'queued')) {
          const delayMs = await delayFirstAttempt(events);
          if (delayMs > 0) {
            setTimeout(() => void drainQueue(), delayMs + 250);
          } else {
            void drainQueue();
          }
        }
        return events;
      });
    }
    // User clicked Cancel in the on-page toast or popup.
    if (type === 'cancel-scrobble') {
      const id = (message as { id?: unknown }).id;
      if (typeof id !== 'string') return undefined;
      return cancelEvent(id);
    }
    // "Sync now" from the popup forces immediate delivery past the undo window.
    if (type === 'sync-now') {
      return drainQueue(true).then(() => undefined);
    }
    return undefined;
  });
});
