import { logRegisteredSites } from '../core/site-registration';
import { handleHeartbeat } from '../core/messages';
import { connectedBackends } from '../backends';
import { drain } from '../core/queue';
import { drainWhenOnlineOrAlarm } from '../core/drain-scheduler';
import type { MediaState } from '../types';

const DRAIN_ALARM = 'queue-drain';

/** Three triggers, one code path (CS-018). */
function drainQueue(): Promise<void> {
  return drainWhenOnlineOrAlarm({
    listConnected: () => connectedBackends(),
    drainQueue: (candidates) => drain(candidates),
  });
}

export default defineBackground(() => {
  // Startup probe: log how many origins still have the scrobbler registered, so a site
  // granted before a browser restart is visibly still tracked (CS-012 builds on this).
  void logRegisteredSites();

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
      return handleHeartbeat((message as { state: MediaState }).state).then((events) => {
        // A freshly queued event is delivered now instead of waiting up to five minutes for
        // the alarm; the alarm stays the backstop for whatever fails here.
        if (events.some((event) => event.status === 'queued')) void drainQueue();
        return events;
      });
    }
    // "Sync now" from the popup.
    if (type === 'sync-now') {
      return drainQueue().then(() => undefined);
    }
    return undefined;
  });
});
