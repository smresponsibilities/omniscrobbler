import { createFallbackEpochFence } from '../core/fallback-navigation';
import { validStartTitleReviewToken } from '../core/start-title-review';
import { requestStartReview } from '../core/history';
import { deliverDigest } from '../core/digest';
import { deliverLibraryReminders } from '../core/library-reminders';
import { tickAiringWatches } from '../core/airing-watch';
import { tickChapterWatches } from '../core/chapter-watch';
import { revokeBackgroundMusic, tickBackgroundMusic } from '../core/music-background';
import { expirePlaylistCache } from '../core/playlist-cache';
import { isMusicRoute, musicSample } from '../core/music-observation';
import {
  customCaptureMatches,
  isLongformConnector,
  matchingCustomRule,
} from '../core/custom-video';
import { loadCustomRules } from '../core/custom-video-store';
import { isLocalFallbackConnector } from '../core/fallback-audio';
import { STRUCTURED_READING_ID, STRUCTURED_VIDEO_ID } from '../core/structured-local-fallback';
import { blockTitle } from '../core/blocklist';
import { sourceMediaKey } from '../core/media-identity';
import { applicationLedger, applicationLedgerDatabase, usesLedger } from '../core/ledger/runtime';
import { createTriageEngine } from '../core/triage/engine';
import { createInspector, validId } from '../core/triage/inspector';
import { projectExtraction } from '../core/extractors/provenance';
import type { TriageRequest } from '../core/triage/triage-contract';
import { purgeCommunityRepository } from '../core/community-connector-repository';
import {
  isTrackingAllowed,
  logRegisteredSites,
  reconcileSiteRegistrations,
  authorizedRegisteredSites,
  restoreOpenSiteDocuments,
  recoverMangaDexReader,
} from '../core/site-registration';
import { handleHeartbeat, resumePendingCaptures } from '../core/messages';
import { observeNowPlaying } from '../core/now-playing';
import { cancelTracking, migrateSessions, type CaptureArbitration } from '../core/tracker';
import type { NowPlayingTransition } from '../types';
import { createArbitration } from '../core/session/arbitration-engine';
import { connectedBackends, registry } from '../backends';
import { cancelEvent, drain, queuedEvents } from '../core/queue';
import { drainWhenOnlineOrAlarm } from '../core/drain-scheduler';
import { rateLimitScheduler } from '../core/sync/runtime-backoff';
import { aniListConflictRows, reconcileAniList } from '../core/sync/anilist-runtime';
import { get, withStorageLock } from '../core/storage';
import { trustedContent, trustedUi, validMediaState } from '../core/message-boundary';
import { isVideoObservation, matchesPlaybackRoute } from '../core/playback-route';
import { tabHasBrowserFocus, tabIsAudible } from '../core/browser-attention';
import { HEARTBEAT_RECEIPT_VERSION, type HeartbeatReceipt } from '../core/heartbeat-receipt';
import { originPattern } from '../core/site-pattern';
import { recordSiteActivity } from '../core/site-activity';
import { capturePolicyAllows, captureStillAllowed } from '../core/capture-policy';
import { isParkedPlayback } from '../core/session/parked-playback';
import { DOCUMENT_WITNESS, validDocumentNonce } from '../core/session/capture-document';

const DRAIN_ALARM = 'queue-drain';
const UNDO_ALARM = 'queue-undo-drain';

/** Explicit opt-in provider now playing never blocks local tracking. */
const publishNowPlaying = async (transition: NowPlayingTransition): Promise<void> => {
  try {
    await observeNowPlaying(transition, {
      sourceAllowed: isTrackingAllowed,
      capturedOccurrence: async (id) =>
        usesLedger()
          ? (await applicationLedger()).getEvent(id)
          : (await get('history'))?.find((row) => row.id === id),
    });
  } catch {
    // Provider now-playing is ephemeral and never blocks local tracking.
  }
};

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

async function triage() {
  return createTriageEngine({
    ledger: await applicationLedger(),
    database: await applicationLedgerDatabase(),
    destinations: registry,
    now: Date.now,
  });
}

export default defineBackground(() => {
  const documents = new Map<
    number,
    {
      epoch: string;
      sourceId?: string;
      beganAt: number;
      witness?: Promise<boolean>;
      fallbackEpoch: ReturnType<typeof createFallbackEpochFence>;
    }
  >();
  // Chromium may report loading for an in-place history traversal. Invalidating
  // outstanding work is correct, but that notification alone does not imply a
  // different writer. Keep just one opaque writer per live tab/native document.
  const structuredWriters = new Map<number, { nativeDocument: string; opaqueOwner: string }>();
  function structuredWriter(tabId: number, nativeDocument: string): string {
    let existing = structuredWriters.get(tabId);
    if (existing?.nativeDocument !== nativeDocument) {
      existing = { nativeDocument, opaqueOwner: crypto.randomUUID() };
      structuredWriters.set(tabId, existing);
    }
    return existing.opaqueOwner;
  }
  async function matchesActiveFrame(tabId: number, nonce: string): Promise<boolean> {
    try {
      return (
        (await browser.tabs.sendMessage(tabId, { type: DOCUMENT_WITNESS }, { frameId: 0 })) ===
        nonce
      );
    } catch {
      return false;
    }
  }
  // Window focus transitions can fall entirely between two sampled pages. Treat
  // a cold worker start as an unobserved interval, too.
  let windowAttention = { at: Date.now() };
  const tabAttention = new Map<number, { at: number }>();
  // A same-document URL change can leave and return to an approved page between
  // heartbeats. Store only the tab-local interruption, never the unapproved URL.
  const routeAttention = new Map<number, { at: number }>();
  browser.windows?.onFocusChanged?.addListener(() => (windowAttention = { at: Date.now() }));
  browser.tabs?.onActivated?.addListener(({ windowId }) => {
    tabAttention.set(windowId, { at: Date.now() });
  });
  browser.windows?.onRemoved?.addListener((windowId) => {
    tabAttention.delete(windowId);
  });
  const foregroundAttention = (windowId: number | undefined, tabId?: number) => {
    const window = windowAttention;
    const tab = tabAttention.get(windowId ?? -1);
    const route = routeAttention.get(tabId ?? -1);
    return {
      interruptedAt: Math.max(window.at, tab?.at ?? 0, route?.at ?? 0),
      // References distinguish two native changes within the same wall-clock millisecond.
      unchanged: () =>
        window === windowAttention &&
        tab === tabAttention.get(windowId ?? -1) &&
        route === routeAttention.get(tabId ?? -1),
    };
  };
  const readerAttentionAt = (windowId: number | undefined) =>
    foregroundAttention(windowId).interruptedAt;

  const forgetDocument = (tabId: number) => {
    documents.delete(tabId);
    if (usesLedger()) {
      void withStorageLock('cs-102:tab:' + tabId, async () => {
        await (await triage()).forgetTab(tabId);
      }).catch(() => {});
    }
  };
  browser.tabs?.onRemoved?.addListener((tabId) => {
    routeAttention.delete(tabId);
    structuredWriters.delete(tabId);
    forgetDocument(tabId);
  });
  browser.tabs?.onUpdated?.addListener((tabId, change, tab) => {
    if (tab.incognito) return;
    if (change.url !== undefined || change.status === 'loading')
      routeAttention.set(tabId, { at: Date.now() });
    if (change.status === 'loading') forgetDocument(tabId);
    const href = change.url ?? (change.status === 'complete' ? tab.url : undefined);
    if (href) void recoverMangaDexReader(tabId, href);
  });
  const purgeLegacyFeed = () => {
    void purgeCommunityRepository().catch(() =>
      console.warn('Unable to purge legacy community feed cache.'),
    );
  };
  purgeLegacyFeed();
  // Startup probe + restore: Chrome wipes dynamic content scripts on extension reload/update
  // while keeping granted host permissions. Reconcile on every worker start, install, and startup.
  const startupSiteAccess = reconcileSiteRegistrations().then(
    () => true,
    () => false,
  );
  void startupSiteAccess
    .then((ready) => (ready ? logRegisteredSites() : undefined))
    .catch(() => {});
  browser.permissions.onRemoved?.addListener((removed) => {
    void reconcileSiteRegistrations(removed.origins).catch(() => {});
    void revokeBackgroundMusic();
  });
  browser.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    const oldSettings = changes.settings?.oldValue as { musicCapture?: unknown } | undefined;
    const newSettings = changes.settings?.newValue as { musicCapture?: unknown } | undefined;
    if (oldSettings?.musicCapture === true && newSettings?.musicCapture !== true)
      void revokeBackgroundMusic();
  });
  browser.runtime.onInstalled?.addListener(({ reason }) => {
    purgeLegacyFeed();
    void reconcileSiteRegistrations()
      .then(async () => {
        if (reason === 'update') await restoreOpenSiteDocuments(await authorizedRegisteredSites());
      })
      .catch(() => {});
  });
  browser.runtime.onStartup?.addListener(() => {
    purgeLegacyFeed();
    void reconcileSiteRegistrations();
  });

  // Top-level alarm registration so it survives MV3 restarts. The alarm itself is what
  // wakes this worker every five minutes even after it has been killed.
  void browser.alarms.create(DRAIN_ALARM, { periodInMinutes: 5 });
  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === DRAIN_ALARM || alarm.name === UNDO_ALARM || alarm.name.startsWith('cs-108:'))
      void drainQueue();
    if (alarm.name === DRAIN_ALARM && usesLedger()) {
      void reconcileAniList().catch(() => {});
      void deliverDigest().catch(() => {});
      void deliverLibraryReminders().catch(() => {});
      void tickAiringWatches().catch(() => {});
      void tickChapterWatches().catch(() => {});
      void tickBackgroundMusic().catch(() => {});
      void expirePlaylistCache().catch(() => {});
    }
  });

  void migrateSessions()
    .then(async () => {
      // Chrome can clear native registrations at an update. First restore the
      // registrations for still-approved sources before classifying their pending rows.
      if (await startupSiteAccess) await resumePendingCaptures(isTrackingAllowed);
    })
    .then(() => drainQueue())
    .catch(() => {});
  void scheduleUndoDrain().catch(() => {});
  if (usesLedger())
    void rateLimitScheduler()
      .then((scheduler) => scheduler.restoreAlarms())
      .catch(() => {});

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
      const tabId = sender.tab?.id;
      const reading = state.kind === 'novel' || state.kind === 'manga';
      const video = isVideoObservation(state);
      const routeBound = reading || video;
      const matchesCurrentRoute = (url: string | undefined) =>
        reading ? state.url === url : matchesPlaybackRoute(state, url);
      if (routeBound && !matchesCurrentRoute(sender.tab?.url)) return undefined;
      const currentPlaybackTab = async () => {
        const tab =
          tabId === undefined ? undefined : await browser.tabs.get(tabId).catch(() => undefined);
        return tab && matchesCurrentRoute(tab.url) ? tab : undefined;
      };
      const currentPlaybackRoute = async () => !routeBound || Boolean(await currentPlaybackTab());
      const selectedPlayerPip = video && (message as { pip?: unknown }).pip === true;
      const browserFocus = (tab: Parameters<typeof tabHasBrowserFocus>[0]) =>
        tabHasBrowserFocus(tab, (id) => browser.windows.get(id, { populate: true }));
      const browserDocument = sender as { documentId?: unknown; documentLifecycle?: unknown };
      if (
        typeof browserDocument.documentLifecycle === 'string' &&
        browserDocument.documentLifecycle !== 'active'
      )
        return undefined;
      const nativeDocument = validId(browserDocument.documentId)
        ? browserDocument.documentId
        : undefined;
      const claimed = (message as { captureDocumentNonce?: unknown }).captureDocumentNonce;
      const legacyNonce =
        nativeDocument === undefined && sender.frameId === 0 && validDocumentNonce(claimed)
          ? claimed
          : undefined;
      const sourceId = nativeDocument ?? (legacyNonce ? 'legacy:' + legacyNonce : undefined);
      const observedAt = Date.now();
      const priorDocument = tabId === undefined ? undefined : documents.get(tabId);
      if (priorDocument && priorDocument.sourceId !== sourceId) return Promise.resolve([]);
      // Back/Forward reuses a document ID, but the browser has begun a new run of
      // active observations. Never let a callback from the prior run authorize it.
      const document =
        tabId === undefined
          ? undefined
          : (priorDocument ?? {
              epoch: crypto.randomUUID(),
              sourceId,
              beganAt: observedAt,
              fallbackEpoch: createFallbackEpochFence(),
              // First claim for this activation must match the browser's current top
              // frame. Concurrent heartbeats share this check instead of bypassing it.
              witness: legacyNonce ? matchesActiveFrame(tabId, legacyNonce) : undefined,
            });
      const documentId = document?.epoch;
      const stillThisDocument = () => tabId === undefined || documents.get(tabId) === document;
      const sourceWindow = sender.tab?.windowId;
      const longformAttention = isLongformConnector(state.connectorId)
        ? foregroundAttention(sourceWindow, tabId)
        : undefined;
      const wantsReceipt =
        (message as { receiptVersion?: unknown }).receiptVersion === HEARTBEAT_RECEIPT_VERSION;
      let activeOccurrence: string | null = null;
      const extraction = projectExtraction((message as { extraction?: unknown }).extraction);
      if (tabId !== undefined && document && !priorDocument) documents.set(tabId, document);
      return (async () => {
        if (document?.witness && !(await document.witness)) {
          if (tabId !== undefined && stillThisDocument()) documents.delete(tabId);
          return [];
        }
        if (!stillThisDocument()) return [];
        if (usesLedger()) await applicationLedger();
        if (
          !(await isTrackingAllowed(state.url, isLocalFallbackConnector(state.connectorId))) ||
          !(await currentPlaybackRoute()) ||
          !(await capturePolicyAllows(state))
        )
          return [];
        const fallbackRevision = (message as { fallbackRevision?: unknown }).fallbackRevision;
        const custom = matchingCustomRule(state.url, await loadCustomRules());
        if (!customCaptureMatches(state, custom, fallbackRevision)) return [];
        if (longformAttention) {
          if (tabId === undefined || documentId === undefined || sourceWindow === undefined)
            return [];
          const navigationEpoch = (message as { fallbackNavigationEpoch?: unknown })
            .fallbackNavigationEpoch;
          const localFallback = isLocalFallbackConnector(state.connectorId);
          // A previously loaded audio-only content script may lack this added epoch,
          // but still must pass its original native URL, permission and revision fences.
          const requiresFallbackEpoch =
            localFallback &&
            (state.connectorId !== 'local-audio-fallback' || navigationEpoch !== undefined);
          const fallbackEpoch = requiresFallbackEpoch
            ? document?.fallbackEpoch.accept(navigationEpoch, observedAt)
            : undefined;
          if (requiresFallbackEpoch && !fallbackEpoch) return [];
          const currentSourceTab = async () => {
            const tab = await browser.tabs.get(tabId).catch(() => undefined);
            return tab?.url === state.url && stillThisDocument() ? tab : undefined;
          };
          const requiresAudio = !['custom-article', 'custom-pdf', STRUCTURED_READING_ID].includes(
            state.connectorId,
          );
          const inForeground = async (tab: Parameters<typeof tabHasBrowserFocus>[0]) =>
            tab?.windowId === sourceWindow &&
            (!requiresAudio || tabIsAudible(tab)) &&
            (await browserFocus(tab)) &&
            longformAttention.unchanged();
          const tab = await currentSourceTab();
          if (!tab) return [];
          const sample =
            state.paused || !(await inForeground(tab)) ? { ...state, paused: true } : state;
          if (
            !stillThisDocument() ||
            !longformAttention.unchanged() ||
            (fallbackEpoch && !fallbackEpoch.unchanged())
          )
            return [];
          const writer =
            (state.connectorId === STRUCTURED_VIDEO_ID ||
              state.connectorId === STRUCTURED_READING_ID) &&
            sender.frameId === 0 &&
            nativeDocument !== undefined
              ? structuredWriter(tabId, nativeDocument)
              : documentId;
          return handleHeartbeat(sample, {
            longformOwner:
              writer + ':' + tabId + (localFallback ? ':' + custom?.writeRevision : ''),
            longformAttentionInterruptedAt: Math.max(
              longformAttention.interruptedAt,
              fallbackEpoch?.interruptedAt ?? 0,
            ),
            onNowPlaying: publishNowPlaying,
            canCapture: async () => {
              if (
                !stillThisDocument() ||
                !(await isTrackingAllowed(
                  sample.url,
                  isLocalFallbackConnector(sample.connectorId),
                )) ||
                !customCaptureMatches(
                  sample,
                  matchingCustomRule(sample.url, await loadCustomRules()),
                  fallbackRevision,
                )
              )
                return false;
              const current = await currentSourceTab();
              return Boolean(
                current &&
                (sample.paused || (await inForeground(current))) &&
                longformAttention.unchanged() &&
                (fallbackEpoch?.unchanged() ?? true) &&
                stillThisDocument(),
              );
            },
          });
        }
        if (
          isMusicRoute(state) &&
          ((await get('settings'))?.musicCapture !== true || !musicSample(state))
        )
          return [];
        let captureArbitration: CaptureArbitration | undefined;
        if (usesLedger() && tabId !== undefined && documentId !== undefined && sender.tab) {
          const tab = await browser.tabs.get(tabId).catch(() => undefined);
          // A navigation or tab lookup failure must not bypass arbitration and create a start.
          if (!tab || !stillThisDocument()) return [];
          if (state.connectorId === 'youtube-music' && !tabIsAudible(tab)) state.paused = true;
          {
            const focused = await browserFocus(tab);
            const audible = !reading && tabIsAudible(tab);
            const explicitReplay =
              !reading &&
              focused &&
              !state.paused &&
              state.progress <= 0.1 &&
              (message as { explicitReplay?: unknown }).explicitReplay === true;
            const arbitration = createArbitration({
              database: await applicationLedgerDatabase(),
              diagnostic: () => {},
            });
            const audibleTabs =
              !reading && !audible
                ? await browser.tabs
                    .query({})
                    .then((tabs) =>
                      tabs.flatMap((item) =>
                        item.id !== undefined && tabIsAudible(item) ? [item.id] : [],
                      ),
                    )
                    .catch(() => undefined)
                : undefined;
            const observation = {
              tabId,
              documentId,
              canonicalKey:
                sourceMediaKey(state) ??
                JSON.stringify([
                  new URL(state.url).origin,
                  state.connectorId,
                  state.kind,
                  state.rawTitle,
                  state.year ?? null,
                  state.season ?? null,
                  state.episode ?? null,
                  ...(reading ? [state.chapter ?? null] : []),
                ]),
              kind: reading ? ('reading' as const) : ('video' as const),
              progress: state.progress,
              observedAt,
              audible,
              focused,
              pip: selectedPlayerPip,
              playing: !state.paused,
              explicitReplay,
              preview: !reading && state.duration !== undefined && state.duration < 5,
              unit: reading ? state.chapter : undefined,
            };
            if (!stillThisDocument()) return [];
            const outcome = await arbitration.observe(observation, audibleTabs);
            if (!stillThisDocument()) return [];
            // Delay unstable reading units until the persisted quiet deadline is met.
            // Paused beats still reach the tracker to stop dwell accumulation.
            if (reading && !state.paused && outcome.readingReady === false) return [];
            // A native focus event can interrupt reading with no background heartbeat.
            // Keep the tracker as the owner of chapter-specific occurrence IDs.
            if (reading) {
              captureArbitration = {
                attentionInterruptedAt: Math.max(
                  outcome.attentionInterruptedAt ?? 0,
                  readerAttentionAt(tab.windowId),
                  document?.beganAt ?? 0,
                ),
              };
            } else {
              captureArbitration = {
                occurrenceId: outcome.occurrenceId,
                explicitReplay: explicitReplay && outcome.reason !== 'scrub-back',
                attentionInterruptedAt: Math.max(
                  outcome.attentionInterruptedAt ?? 0,
                  document?.beganAt ?? 0,
                ),
                nativeVideoDocument: sourceId,
              };
            }
            if (
              outcome.reason === 'background' ||
              outcome.reason === 'preview' ||
              outcome.reason === 'stale'
            ) {
              const reason = outcome.reason;
              await withStorageLock('cs-102:tab:' + tabId, async () => {
                if (!stillThisDocument()) return;
                const engine = await triage();
                await engine.beginDocument(tabId, documentId);
                await engine.recordDecision({
                  tabId,
                  documentId,
                  observedAt,
                  evidence: { stage: 'arbitration', reason },
                });
              }).catch(() => {});
              return [];
            }
          }
        }
        const playbackStillAuthorized = async () => {
          if (!routeBound) return true;
          const tab = await currentPlaybackTab();
          if (!tab) return false;
          if (reading) {
            return (await browserFocus(tab)) && readerAttentionAt(tab.windowId) <= observedAt;
          }
          if (!usesLedger()) return true;
          if (captureArbitration?.explicitReplay) return browserFocus(tab);
          return selectedPlayerPip || tabIsAudible(tab) || (await browserFocus(tab));
        };
        let decision: { shortPlayback: boolean; thresholdMet: boolean } | undefined;
        let ambiguousIdentity = false;
        let admittedOccurrence: string | undefined;
        const canCapture = async () =>
          stillThisDocument() &&
          (await isTrackingAllowed(state.url)) &&
          customCaptureMatches(state, matchingCustomRule(state.url, await loadCustomRules())) &&
          (!isMusicRoute(state) || (await get('settings'))?.musicCapture === true) &&
          (await playbackStillAuthorized()) &&
          stillThisDocument();
        const events = await handleHeartbeat(state, {
          tabId,
          onNowPlaying: publishNowPlaying,
          onAmbiguous: () => {
            ambiguousIdentity = true;
          },
          onAdmitted: (id) => {
            admittedOccurrence = id;
          },
          arbitration: captureArbitration,
          canCapture,
          canResolveSource: isTrackingAllowed,
          onDecision: (value) => {
            decision = value;
          },
        });
        if (usesLedger() && tabId !== undefined && documentId !== undefined && decision) {
          const evidence = decision as { shortPlayback: boolean; thresholdMet: boolean };
          await withStorageLock('cs-102:tab:' + tabId, async () => {
            if (!stillThisDocument()) return;
            const engine = await triage();
            await engine.beginDocument(tabId, documentId);
            await createInspector(await applicationLedgerDatabase(), Date.now).bindEvents(
              tabId,
              documentId,
              events.map((event) => event.id),
            );
            await engine.recordDecision({
              tabId,
              documentId,
              observedAt,
              siteUrl: state.url,
              evidence: {
                stage: 'capture',
                matched: true,
                hostPermission: true,
                consent: true,
                paused: state.paused,
                ...evidence,
                ...(ambiguousIdentity ? { ambiguousIdentity } : {}),
                ...(extraction ? { extraction } : {}),
              },
            });
          }).catch(() => {});
        }
        if (
          admittedOccurrence &&
          (await recordSiteActivity(originPattern(state.url), observedAt, () =>
            captureStillAllowed(state, canCapture),
          ).catch(() => false))
        ) {
          activeOccurrence = admittedOccurrence;
        } else if (
          !admittedOccurrence &&
          events.length > 0 &&
          (await captureStillAllowed(state, canCapture).catch(() => false))
        ) {
          // A valid completed/paused event may still need its undo UI without renewing activity.
          activeOccurrence = events[0]!.id;
        }
        return events;
      })().then(async (events) => {
        // A freshly queued event is delayed by an undo window (CS-078) before drain.
        if (events.some((event) => event.status === 'queued')) {
          await scheduleUndoDrain().catch(() => {});
          void drainQueue();
        }
        if (!wantsReceipt) return events; // Older tabs may remain loaded during an update.
        return {
          version: HEARTBEAT_RECEIPT_VERSION,
          occurrenceId: activeOccurrence,
          events: activeOccurrence ? events.filter((event) => event.id === activeOccurrence) : [],
        } satisfies HeartbeatReceipt;
      });
    }
    if (type === 'cancel-tracking') {
      const state = (message as { state?: unknown }).state;
      const tabId = sender.tab?.id;
      const href = sender.tab?.url;
      if (
        !validMediaState(state) ||
        !trustedContent(sender, browser.runtime.id, state.url) ||
        tabId === undefined ||
        !href
      ) {
        return undefined;
      }
      const source = sourceMediaKey(state);
      if (href !== state.url && (!source || source !== sourceMediaKey({ ...state, url: href }))) {
        return undefined;
      }
      return (async () => {
        if (!(await isTrackingAllowed(state.url))) return false;
        return cancelTracking(state, tabId, publishNowPlaying);
      })();
    }
    if (type === 'review-start-title' || type === 'block-start-title') {
      const { id, title, basis } = message as { id?: unknown; title?: unknown; basis?: unknown };
      if (
        typeof id !== 'string' ||
        !id.length ||
        id.length > 256 ||
        (type === 'review-start-title' &&
          (typeof title !== 'string' ||
            !title.trim() ||
            title.length > 500 ||
            !validStartTitleReviewToken(basis))) ||
        !usesLedger()
      ) {
        return undefined;
      }
      return (async () => {
        const row = await (await applicationLedger()).getEvent(id);
        if (
          !row?.startedOnly ||
          !trustedContent(sender, browser.runtime.id, row.state.url) ||
          !(await isTrackingAllowed(row.state.url))
        ) {
          return false;
        }
        const href = sender.tab?.url;
        const source = sourceMediaKey(row.state);
        if (
          !href ||
          (href !== row.state.url &&
            (!source || source !== sourceMediaKey({ ...row.state, url: href })))
        ) {
          return false;
        }
        const sessions = (await get('sessions')) ?? {};
        if (
          !Object.entries(sessions).some(
            ([key, session]) =>
              !isParkedPlayback(key) &&
              session.tabId === sender.tab?.id &&
              session.occurrenceId === id,
          )
        ) {
          return false;
        }
        if (type === 'block-start-title') {
          // Derive the title from the authorized occurrence, not a page-supplied string.
          if (!row.state.rawTitle.trim() || row.state.rawTitle.trim().length > 500) return false;
          await blockTitle(row.state.rawTitle);
          return true;
        }
        return typeof title === 'string' && validStartTitleReviewToken(basis)
          ? requestStartReview(id, title, basis)
          : false;
      })();
    }
    // User clicked Cancel in the on-page toast or popup.
    if (type === 'cancel-scrobble') {
      const id = (message as { id?: unknown }).id;
      if (typeof id !== 'string' || id.length > 256) return undefined;
      if (trustedUi(sender, browser.runtime.id, browser.runtime.getURL('/')))
        return cancelEvent(id);
      return (async () => {
        const ledger = usesLedger() ? await applicationLedger() : undefined;
        const reviewed = ledger ? await ledger.reviewHistoryEdit(id) : undefined;
        const row = ledger
          ? reviewed?.entry
          : ((await get('history')) ?? []).find((event) => event.id === id);
        if (
          !row ||
          !trustedContent(sender, browser.runtime.id, row.state.url) ||
          !(await isTrackingAllowed(row.state.url))
        )
          return false;
        const sessions = (await get('sessions')) ?? {};
        if (
          !Object.entries(sessions).some(
            ([key, session]) =>
              !isParkedPlayback(key) &&
              session.tabId === sender.tab?.id &&
              session.occurrenceId === id,
          )
        )
          return false;
        // Authorization above can await permission and session reads. Never cancel a newer
        // durable occurrence or queue version than the one those reads authorized.
        return reviewed ? cancelEvent(id, reviewed.basis) : cancelEvent(id);
      })();
    }
    if (
      type === 'triage-inspect' ||
      type === 'triage-destination-inspect' ||
      type === 'triage-list' ||
      type === 'triage-reconciliation-conflicts' ||
      type === 'triage-reconcile-now' ||
      type === 'triage-apply'
    ) {
      if (!trustedUi(sender, browser.runtime.id, browser.runtime.getURL('/')) || !usesLedger())
        return undefined;
      return (async () => {
        if (type === 'triage-reconciliation-conflicts') return aniListConflictRows();
        if (type === 'triage-reconcile-now') return reconcileAniList();
        const engine = await triage();
        if (type === 'triage-inspect' || type === 'triage-destination-inspect') {
          const tabId = (message as { tabId?: unknown }).tabId;
          if (typeof tabId !== 'number' || !Number.isSafeInteger(tabId) || tabId < 0)
            return undefined;
          return type === 'triage-inspect'
            ? engine.inspectTab(tabId)
            : createInspector(await applicationLedgerDatabase(), Date.now).inspectDestination(
                tabId,
              );
        }
        if (type === 'triage-list') {
          const after = (message as { after?: unknown }).after;
          if (after !== undefined && typeof after !== 'string') return undefined;
          return engine.list(50, after);
        }
        return engine.apply((message as { request: TriageRequest }).request);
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
