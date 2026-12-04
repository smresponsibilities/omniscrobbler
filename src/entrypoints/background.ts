import { applicationLedger, usesLedger } from '../core/ledger/runtime';
import { purgeCommunityRepository } from '../core/community-connector-repository';
import {
  isTrackingAllowed,
  logRegisteredSites,
  reconcileSiteRegistrations,
} from '../core/site-registration';
import { handleHeartbeat, resumePendingCaptures } from '../core/messages';
import { migrateSessions } from '../core/tracker';
import { connectedBackends } from '../backends';
import { cancelEvent, drain, queuedEvents } from '../core/queue';
import { drainWhenOnlineOrAlarm } from '../core/drain-scheduler';
import { get, withStorageLock } from '../core/storage';
import { trustedContent, trustedUi, validMediaState } from '../core/message-boundary';

const DRAIN_ALARM = 'queue-drain';
const UNDO_ALARM = 'queue-undo-drain';

/** A timer for responsiveness, an alarm for suspended worker recovery. */
let timer: ReturnType<typeof setTimeout> | undefined;
let timerAt = Infinity;
async function scheduleUndoDrain(): Promise<void> {
  await withStorageLock('undo-alarm', async () => {
    const deadlines = (await queuedEvents())
      .filter((event) => event.status === 'queued' && (event.undoUntil ?? 0) > Date.now())
      .map((event) => event.undoUntil!);
    if (!deadlines.length) return;
    const earliest = Math.min(...deadlines);
    const now = Date.now();
    const when = Math.max(earliest + 250, now + 30_000);
    const existing = await browser.alarms.get(UNDO_ALARM);
    if (!existing || existing.scheduledTime > when) {
      await browser.alarms.create(UNDO_ALARM, { when });
    }
    const fastAt = Math.max(now, earliest) + 250;
    if (fastAt < timerAt) {
      if (timer !== undefined) clearTimeout(timer);
      timerAt = fastAt;
      timer = setTimeout(
        () => {
          timer = undefined;
          timerAt = Infinity;
          void drainQueue();
        },
        Math.max(0, fastAt - Date.now()),
      );
    }
  });
}

/** All triggers use the same single-flight queue owner. */
async function drainQueue(force = false): Promise<void> {
  if (usesLedger()) await applicationLedger();
  await drainWhenOnlineOrAlarm({
    listConnected: () => connectedBackends(),
    drainQueue: (candidates) => drain(candidates, undefined, force ? { force: true } : undefined),
  });
  // Do not spin on consent-paused or disconnected items whose undo has already expired.
  await scheduleUndoDrain().catch(() => {});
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
  void reconcileSiteRegistrations()
    .then(() => logRegisteredSites())
    .catch(() => {});
  browser.permissions.onRemoved?.addListener(() => reconcileSiteRegistrations().catch(() => {}));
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
    if (alarm.name === DRAIN_ALARM || alarm.name === UNDO_ALARM) void drainQueue();
  });

  void migrateSessions()
    .then(() => resumePendingCaptures())
    .then(() => drainQueue())
    .catch(() => {});
  void scheduleUndoDrain().catch(() => {});

  // Back online: drain immediately instead of waiting for the next alarm tick.
  self.addEventListener('online', () => void drainQueue());

  // Registered at the top level of the worker so the listener exists before any async
  // work and survives MV3 restarts (CS-010).
  function handleMessage(
    message: unknown,
    sender: Parameters<Parameters<typeof browser.runtime.onMessage.addListener>[0]>[1],
  ): Promise<unknown> | undefined {
    if (typeof message !== 'object' || message === null) return undefined;
    const type = (message as { type?: string }).type;
    if (type === 'heartbeat') {
      const state = (message as { state?: unknown }).state;
      if (!validMediaState(state) || !trustedContent(sender, browser.runtime.id, state.url))
        return undefined;
      return (async () => {
        if (usesLedger()) await applicationLedger();
        if (!(await isTrackingAllowed(state.url))) return [];
        return handleHeartbeat(state, {
          tabId: sender.tab?.id,
          canCapture: () => isTrackingAllowed(state.url),
        });
      })().then(async (events) => {
        // A freshly queued event is delayed by an undo window (CS-078) before drain.
        if (events.some((event) => event.status === 'queued')) {
          await scheduleUndoDrain().catch(() => {});
          void drainQueue();
        }
        return events;
      });
    }
    // User clicked Cancel in the on-page toast or popup.
    if (type === 'cancel-scrobble') {
      const id = (message as { id?: unknown }).id;
      if (typeof id !== 'string' || id.length > 256) return undefined;
      if (trustedUi(sender, browser.runtime.id, browser.runtime.getURL('/')))
        return cancelEvent(id);
      return (async () => {
        const row = usesLedger()
          ? await (await applicationLedger()).getEvent(id)
          : ((await get('history')) ?? []).find((event) => event.id === id);
        if (
          !row ||
          !trustedContent(sender, browser.runtime.id, row.state.url) ||
          !(await isTrackingAllowed(row.state.url))
        )
          return false;
        const sessions = (await get('sessions')) ?? {};
        if (
          !Object.values(sessions).some(
            (session) => session.tabId === sender.tab?.id && session.occurrenceId === id,
          )
        )
          return false;
        return cancelEvent(id);
      })();
    }
    // "Sync now" from the popup forces immediate delivery past the undo window.
    if (type === 'sync-now') {
      if (!trustedUi(sender, browser.runtime.id, browser.runtime.getURL('/'))) return undefined;
      return drainQueue(true).then(() => undefined);
    }
    return undefined;
  }

  // Chromium before 148 cannot reliably deliver a returned Promise as the
  // response. The callback contract also works in Firefox. Only claim messages
  // that passed our existing trust/type gates; never swallow unrelated messages.
  browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
    const response = handleMessage(message, sender);
    if (!response) return undefined;
    void response.then(
      (value) => sendResponse(value),
      () => {
        console.warn('OmniScrobbler background message failed.');
        sendResponse(undefined);
      },
    );
    return true;
  });
});
