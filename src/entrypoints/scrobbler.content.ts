import {
  startTitleReviewSnapshot,
  startTitleReviewToken,
  validStartTitleReviewToken,
} from '../core/start-title-review';
import { createDocumentNonce, DOCUMENT_WITNESS } from '../core/session/capture-document';
import { sourceMediaKey } from '../core/media-identity';
import {
  createPlaybackRouteGuard,
  markPlaybackLoad,
  selectedPlayerIsPictureInPicture,
} from '../core/playback-route';
import { browser } from 'wxt/browser';
import { createFallbackNavigation } from '../core/fallback-navigation';
import { isLocalFallbackKind, isLocalFallbackConnector } from '../core/fallback-audio';
import {
  isStructuredFallbackKind,
  STRUCTURED_VIDEO_KIND,
  withStructuredFallback,
} from '../core/structured-local-fallback';
import { genericReading, genericVideo, pickConnector, type DocumentLike } from '../connectors';
import { pageGlobals } from '../connectors/cms-globals';
import { getExtraction } from '../core/extractors/provenance';
import { HEARTBEAT_RECEIPT_VERSION, parseHeartbeatReceipt } from '../core/heartbeat-receipt';
import { createPageToast, type PageToastOptions } from '../core/page-toast';
import { createPageAccessGate } from '../core/page-access-gate';
import { notificationModeFromSettings, type NotificationMode } from '../core/notification-mode';
import { LEARNING_KEY, selectedLearningVideos, learningVideoKey } from '../core/learning-selection';
import { musicOrigin } from '../core/music-observation';
import {
  CUSTOM_VIDEO_KEY,
  customRules,
  matchingCustomRule,
  readCustomVideo,
  readCustomReader,
  customConnectorId,
  customMediaKind,
  isLongformConnector,
  readCustomLongform,
  type CustomVideoRule,
} from '../core/custom-video';
import { coverPalette } from '../ui/cover-tint';
import { coverStamp } from '../ui/format';
import type { Connector, MediaState } from '../types';

function musicOptIn(value: unknown): boolean {
  return (
    !!value && typeof value === 'object' && 'musicCapture' in value && value.musicCapture === true
  );
}

const TICK_MS = 10_000;
const HIDE_LIMIT_MS = 5 * 60_000;
const SCROLL_COALESCE_MS = 400;
const CONTENT_GUARD_KEY = '__omniscrobbler_started__';

export interface HeartbeatDeps {
  connector: Connector;
  send(state: MediaState): void;
  isHidden(): boolean;
  /** Register a handler for the document visibilitychange event; returns an unsubscribe. */
  onVisibilityChange(handler: () => void): () => void;
  /**
   * Register a handler for page scroll events; returns an unsubscribe. Scroll storms are
   * coalesced by the engine into one trailing evaluation per 400ms window (CS-088 follow-up).
   */
  onScroll?(handler: () => void): () => void;
  onError?(error: unknown): void;
  /** Run one read immediately on startup instead of waiting for the first interval tick. */
  immediate?: boolean;
}

/**
 * Wrap `pickConnector` so the heartbeat loop re-evaluates the active page on every tick.
 * Prevents the script from permanently exiting on `null` at `document_idle` or staying stuck
 * on `generic-reading` when an SPA mounts a `<video>` asynchronously.
 */
export function createDynamicConnector(pick: () => Connector | null): Connector {
  return {
    id: 'dynamic-host',
    kind: 'movie',
    matches: [],
    read() {
      const picked = pick();
      return picked ? picked.read() : null;
    },
  };
}

/**
 * Heartbeat engine shared by every connector: poll read() every 10 seconds and on
 * visibilitychange, forward each non-null state to the background, survive a throwing
 * connector, and suspend polling after five continuously hidden minutes. Visibility resumes it.
 */
export function startHeartbeats(deps: HeartbeatDeps): () => void {
  let stopped = false;
  let hiddenAt: number | null = null;
  let activeVideo = false;
  let timer: ReturnType<typeof setInterval> | undefined;
  let scrollTimer: ReturnType<typeof setTimeout> | undefined;

  const reportError =
    deps.onError ?? ((error: unknown) => console.error('[scrobbler] read failed', error));

  // A scroll burst fires dozens of times per second; one trailing evaluation per quiet
  // window keeps reading cheap without missing a late-mounting player.
  const unsubscribeScroll = deps.onScroll?.(() => {
    if (stopped || timer === undefined) return;
    if (scrollTimer !== undefined) return;
    scrollTimer = setTimeout(() => {
      scrollTimer = undefined;
      tick();
    }, SCROLL_COALESCE_MS);
  });

  function tick(): void {
    if (stopped) return;
    if (deps.isHidden()) {
      if (hiddenAt === null) {
        hiddenAt = Date.now();
      } else if (!activeVideo && Date.now() - hiddenAt > HIDE_LIMIT_MS) {
        suspendPolling();
        return;
      }
    } else {
      hiddenAt = null;
    }
    let state: MediaState | null;
    try {
      state = deps.connector.read();
    } catch (error) {
      reportError(error);
      return;
    }
    activeVideo =
      state !== null &&
      state.kind !== 'novel' &&
      state.kind !== 'manga' &&
      !state.paused &&
      (state.live === true ||
        (typeof state.duration === 'number' && Number.isFinite(state.duration)));
    if (state !== null) {
      const reading = state.kind === 'novel' || state.kind === 'manga';
      deps.send(reading && deps.isHidden() ? { ...state, paused: true } : state);
    }
  }

  timer = setInterval(tick, TICK_MS);
  const unsubscribeVisibility = deps.onVisibilityChange(() => {
    if (stopped) return;
    if (timer === undefined) {
      hiddenAt = null;
      timer = setInterval(tick, TICK_MS);
    }
    tick();
  });

  if (deps.immediate) {
    tick();
  }

  function suspendPolling(): void {
    if (timer !== undefined) clearInterval(timer);
    timer = undefined;
    if (scrollTimer !== undefined) {
      clearTimeout(scrollTimer);
      scrollTimer = undefined;
    }
  }

  function stopAll(): void {
    if (stopped) return;
    stopped = true;
    suspendPolling();
    unsubscribeVisibility();
    unsubscribeScroll?.();
  }

  return stopAll;
}

function mediaItemKey(state: MediaState): string {
  return (
    sourceMediaKey(state) ??
    [
      state.connectorId,
      state.url,
      state.kind,
      state.rawTitle.trim().toLowerCase(),
      state.season ?? '',
      state.episode ?? '',
      state.chapter ?? '',
    ].join(':')
  );
}

export function formatToastDetail(state: MediaState): string {
  const parts: string[] = [state.kind];
  if (state.season !== undefined && state.episode !== undefined) {
    parts.push(`S${state.season}E${state.episode}`);
  } else if (state.chapter !== undefined) {
    parts.push(`Ch ${state.chapter}`);
  }
  // No percent: minutes of progress add noise, not signal (UI_CRAFT_GUIDE.md step 1).
  return parts.join(' · ');
}

/** Position-only label for the toast status line: "S1E12", "Ch 4", or null. */
export function positionLabel(state: MediaState): string | null {
  if (state.season !== undefined && state.episode !== undefined) {
    return `S${state.season}E${state.episode}`;
  }
  if (state.episode !== undefined) return `Ep ${state.episode}`;
  if (state.chapter !== undefined) {
    return `Ch ${state.chapter}`;
  }
  return null;
}

/** Serif stamp on the toast cover plate: "Ep 12", "Ch 4", "Film". */
export function posterTextFor(state: MediaState): string {
  return coverStamp(state);
}

interface DocumentAttachment {
  onDispose(cleanup: () => void): void;
  dispose(): void;
  readonly disposed: boolean;
}

/** Registration and explicit open-tab injection may race. Only the owner can release the slot. */
function oncePerDocument(start: (attachment: DocumentAttachment) => Promise<void>) {
  return async () => {
    if (browser.extension?.inIncognitoContext) return;
    const globals = globalThis as Record<string, unknown>;
    if (globals[CONTENT_GUARD_KEY]) return;
    const cleanups: Array<() => void> = [];
    let disposed = false;
    const attachment: DocumentAttachment = {
      get disposed() {
        return disposed;
      },
      onDispose(cleanup) {
        if (disposed) cleanup();
        else cleanups.push(cleanup);
      },
      dispose() {
        if (disposed) return;
        disposed = true;
        for (const cleanup of cleanups.reverse()) {
          // A detached extension context may already have lost one of its APIs.
          try {
            cleanup();
          } catch {
            /* Continue releasing the remaining listeners. */
          }
        }
        cleanups.length = 0;
        if (globals[CONTENT_GUARD_KEY] === attachment) delete globals[CONTENT_GUARD_KEY];
      },
    };
    globals[CONTENT_GUARD_KEY] = attachment;
    try {
      await start(attachment);
    } catch (error) {
      attachment.dispose();
      throw error;
    }
  };
}

export default defineContentScript({
  registration: 'runtime',
  main: oncePerDocument(async (attachment) => {
    const toast = createPageToast(document);
    let showingTracking = false;
    let nextReceipt = 0;
    let latestReceipt = 0;
    let latestAdmittedOccurrence: string | null = null;
    let latestMediaKey: string | null = null;
    const hideNotice = () => {
      showingTracking = false;
      toast.hide();
    };
    const cancelledKeys = new Set<string>();
    const dismissedKeys = new Set<string>();
    const shownTrackingKeys = new Set<string>();
    const shownStartedIds = new Set<string>();
    const shownCompletionIds = new Set<string>();
    const activeEventByKey = new Map<string, string>();

    const access = createPageAccessGate();
    let intentChanged = false;
    let notificationMode: NotificationMode = 'all';
    let settingsChanged = false;
    let musicEnabled = false;
    let customChanged = false;
    let custom: CustomVideoRule[] = [];
    let customInvalid = false;
    function readCustomSettings(raw: unknown) {
      try {
        custom = customRules(raw);
        customInvalid = false;
      } catch {
        custom = [];
        customInvalid = true;
      }
    }
    let learningChanged = false;
    let learningVideos = new Set<string>();
    const onSettingsChanged: Parameters<typeof browser.storage.onChanged.addListener>[0] = (
      changes,
      area,
    ) => {
      if (area !== 'local') return;
      if (changes.trackedSiteIntent) {
        intentChanged = true;
        if (access.update(changes.trackedSiteIntent.newValue, location.href)) {
          if (!access.allowed) {
            hideNotice();
            latestAdmittedOccurrence = null;
            latestMediaKey = null;
            shownTrackingKeys.clear();
          } else {
            document.dispatchEvent(new Event('visibilitychange'));
          }
        }
      }
      if (changes.settings) {
        settingsChanged = true;
        notificationMode = notificationModeFromSettings(changes.settings.newValue);
        musicEnabled = musicOptIn(changes.settings.newValue);
      }
      if (changes[CUSTOM_VIDEO_KEY]) {
        customChanged = true;
        readCustomSettings(changes[CUSTOM_VIDEO_KEY].newValue);
      }
      if (changes[LEARNING_KEY]) {
        learningChanged = true;
        learningVideos = selectedLearningVideos(changes[LEARNING_KEY].newValue);
      }
    };
    // Unloading while the first preference read is pending must not start a second, stale owner.
    const onStartupHide = (event: PageTransitionEvent) => {
      if (!event.persisted) attachment.dispose();
    };
    window.addEventListener('pagehide', onStartupHide);
    attachment.onDispose(() => window.removeEventListener('pagehide', onStartupHide));
    browser.storage.onChanged.addListener(onSettingsChanged);
    attachment.onDispose(() => browser.storage.onChanged.removeListener(onSettingsChanged));
    try {
      const stored = await browser.storage.local.get([
        'settings',
        LEARNING_KEY,
        CUSTOM_VIDEO_KEY,
        'trackedSiteIntent',
      ]);
      if (attachment.disposed) return;
      if (!intentChanged) access.update(stored.trackedSiteIntent, location.href);
      if (!settingsChanged) {
        notificationMode = notificationModeFromSettings(stored.settings);
        musicEnabled = musicOptIn(stored.settings);
      }
      if (!customChanged) readCustomSettings(stored[CUSTOM_VIDEO_KEY]);
      if (!learningChanged) learningVideos = selectedLearningVideos(stored[LEARNING_KEY]);
    } catch (error) {
      if (attachment.disposed) return;
      // Silence isn't a valid intent snapshot. Permit a fresh injection rather than retaining
      // a dormant guard forever; a competing real intent notification remains authoritative.
      if (!intentChanged) throw error;
    }

    let replayRequested = false;
    let replayGeneration = 0;
    const onReplayClick = (event: MouseEvent) => {
      if (event.isTrusted && event.target instanceof HTMLVideoElement && event.target.ended) {
        replayRequested = true;
      }
    };
    document.addEventListener('click', onReplayClick, true);
    attachment.onDispose(() => document.removeEventListener('click', onReplayClick, true));
    let route = location.href;
    let generation = 0;
    let parked = false;
    const fallbackNavigation = createFallbackNavigation(route, () => {
      if (
        !attachment.disposed &&
        !parked &&
        custom.some((rule) => rule.origin === location.origin && isLocalFallbackKind(rule.kind))
      )
        document.dispatchEvent(new Event('visibilitychange'));
    });
    const noteRoute = (entryChanged = false) => {
      const href = location.href;
      fallbackNavigation.observe(href, entryChanged);
      if (href === route) return;
      route = href;
      generation++;
      replayRequested = false;
      hideNotice();
      latestAdmittedOccurrence = null;
      latestMediaKey = null;
    };
    const nativeNavigation = (window as Window & { navigation?: EventTarget }).navigation;
    const onNativeHistoryEntry = () => noteRoute(true);
    const onFallbackHistory = () => noteRoute();
    nativeNavigation?.addEventListener?.('currententrychange', onNativeHistoryEntry);
    window.addEventListener('popstate', onFallbackHistory);
    window.addEventListener('hashchange', onFallbackHistory);
    attachment.onDispose(() => {
      fallbackNavigation.dispose();
      nativeNavigation?.removeEventListener?.('currententrychange', onNativeHistoryEntry);
      window.removeEventListener('popstate', onFallbackHistory);
      window.removeEventListener('hashchange', onFallbackHistory);
    });
    const playbackRoute = createPlaybackRouteGuard();
    let fallbackRevision: string | undefined;
    const connector = createDynamicConnector(() => {
      fallbackRevision = undefined;
      noteRoute();
      if (!access.allowed) return null;
      if (musicOrigin(location.href) && !musicEnabled) return null;
      if (customInvalid) return null;
      const rule = matchingCustomRule(location.href, custom);
      if (rule && !isLocalFallbackKind(rule.kind))
        return {
          id: customConnectorId(rule),
          kind: customMediaKind(rule),
          matches: [],
          read: () =>
            isLongformConnector(customConnectorId(rule))
              ? readCustomLongform(document, location.href, rule, Date.now())
              : customConnectorId(rule) === 'custom-reader'
                ? readCustomReader(document, location.href, rule, Date.now())
                : readCustomVideo(document, location.href, rule, Date.now()),
        };
      const builtIn = pickConnector(
        location.href,
        document as unknown as DocumentLike,
        undefined,
        pageGlobals(),
      );
      if (!rule || !isLocalFallbackKind(rule.kind) || !rule.writeRevision) return builtIn;
      const readFallback = () => {
        const state = readCustomLongform(document, location.href, rule, Date.now());
        if (state) fallbackRevision = rule.writeRevision;
        return state;
      };
      if (isStructuredFallbackKind(rule.kind))
        return withStructuredFallback(
          builtIn,
          rule.kind === STRUCTURED_VIDEO_KIND ? genericVideo : genericReading,
          readFallback,
        );
      return (
        builtIn ?? { id: customConnectorId(rule), kind: 'movie', matches: [], read: readFallback }
      );
    });
    const captureDocumentNonce = createDocumentNonce();
    const onWitness: Parameters<typeof browser.runtime.onMessage.addListener>[0] = (
      message,
      sender,
      respond,
    ) => {
      if (
        !parked &&
        !attachment.disposed &&
        !sender.tab &&
        sender.id === browser.runtime.id &&
        (message as { type?: unknown } | null)?.type === DOCUMENT_WITNESS
      )
        respond(captureDocumentNonce);
    };
    browser.runtime.onMessage?.addListener(onWitness);
    attachment.onDispose(() => browser.runtime.onMessage?.removeListener(onWitness));
    const stop = startHeartbeats({
      connector,
      immediate: true,
      send: (state) => {
        if (parked || !playbackRoute.accept(state)) return;
        const isFallback = isLocalFallbackConnector(state.connectorId);
        const fallbackNavigationEpoch = isFallback
          ? fallbackNavigation.sample(state.url)
          : undefined;
        if (isFallback && (fallbackNavigationEpoch === undefined || state.url !== location.href))
          return;
        const explicitReplay = replayRequested && !state.paused && state.progress <= 0.1;
        if (explicitReplay) {
          replayGeneration++;
          generation++;
        }
        if (explicitReplay || state.progress > 0.1) replayRequested = false;
        const key = JSON.stringify([mediaItemKey(state), replayGeneration]);
        const readGeneration = generation;
        const accessEpoch = access.epoch;
        if (!access.allowed || cancelledKeys.has(key)) return;

        if (latestMediaKey !== key) {
          if (showingTracking) hideNotice();
          latestMediaKey = key;
          latestAdmittedOccurrence = null;
        }
        const onCancel = (): boolean | Promise<boolean> => {
          if (
            attachment.disposed ||
            !access.accepts(accessEpoch) ||
            latestMediaKey !== key ||
            readGeneration !== generation ||
            route !== location.href
          )
            return false;
          const id = activeEventByKey.get(key);
          if (!id) return false;
          return browser.runtime.sendMessage({ type: 'cancel-scrobble', id }).then(
            (accepted) => {
              if (accepted === true) cancelledKeys.add(key);
              return accepted === true;
            },
            () => false,
          );
        };

        const palette = coverPalette(state.kind, state.rawTitle);
        const toastTint = {
          posterGradient: palette.posterGradient,
          glowA: palette.glowA,
          cardTop: palette.cardTop,
          cardBot: palette.cardBot,
        };
        const toastOpts = (mode: PageToastOptions['mode'], title: string): PageToastOptions => ({
          mode,
          title,
          detail: positionLabel(state) ?? undefined,
          posterText: posterTextFor(state),
          tint: toastTint,
          onCancel,
        });

        const inSpecialView = () =>
          learningVideos.has(learningVideoKey(state.url) ?? '') ||
          state.connectorId === 'youtube-music' ||
          isLongformConnector(state.connectorId);
        if (inSpecialView()) hideNotice();
        const sequence = ++nextReceipt;

        const onReceipt = (raw: unknown) => {
          if (
            attachment.disposed ||
            !access.accepts(accessEpoch) ||
            readGeneration !== generation ||
            latestMediaKey !== key ||
            route !== location.href ||
            inSpecialView()
          )
            return;
          const receipt = parseHeartbeatReceipt(raw);
          const id = receipt?.occurrenceId ?? null;
          const event = receipt?.events[0];
          if (sequence < latestReceipt && (!id || id !== latestAdmittedOccurrence || !event))
            return;
          if (sequence >= latestReceipt) {
            latestReceipt = sequence;
            latestAdmittedOccurrence = id;
          }
          if (!id) {
            if (showingTracking) {
              hideNotice();
              shownTrackingKeys.delete(key);
            }
            return;
          }
          activeEventByKey.set(key, id);
          if (cancelledKeys.has(key)) {
            if (event)
              void browser.runtime.sendMessage({ type: 'cancel-scrobble', id }).catch(() => {});
            return;
          }
          if (!event) {
            if (
              notificationMode === 'all' &&
              !state.paused &&
              !shownTrackingKeys.has(key) &&
              !dismissedKeys.has(key)
            ) {
              shownTrackingKeys.add(key);
              showingTracking = true;
              toast.show({
                ...toastOpts('tracking', state.rawTitle),
                eventId: id,
                onDismiss: () => {
                  showingTracking = false;
                  dismissedKeys.add(key);
                },
              });
            }
            return;
          }
          if (event.startedOnly) {
            if (
              notificationMode === 'all' &&
              !dismissedKeys.has(key) &&
              !shownStartedIds.has(event.id)
            ) {
              shownStartedIds.add(event.id);
              shownTrackingKeys.add(key);
              showingTracking = false;
              // The toast displays the raw capture. If a separate extension view already set a
              // private review title, this on-page form must neither expose nor overwrite it.
              const shownTitle =
                event.reviewTitle === undefined ? startTitleReviewSnapshot(event) : undefined;
              let confirmedTitleToken: string | undefined;
              toast.show({
                ...toastOpts('started', event.state.rawTitle),
                eventId: event.id,
                onDismiss: () => dismissedKeys.add(key),
                onBlockTitle: async () => {
                  if (
                    attachment.disposed ||
                    !access.accepts(accessEpoch) ||
                    readGeneration !== generation ||
                    route !== location.href
                  ) {
                    return false;
                  }
                  return (
                    (await browser.runtime.sendMessage({
                      type: 'block-start-title',
                      id: event.id,
                    })) === true
                  );
                },
                onReviewTitle: async (title) => {
                  if (
                    attachment.disposed ||
                    !access.accepts(accessEpoch) ||
                    readGeneration !== generation ||
                    route !== location.href ||
                    !shownTitle
                  ) {
                    return false;
                  }
                  const basis = confirmedTitleToken ?? (await startTitleReviewToken(shownTitle));
                  if (
                    attachment.disposed ||
                    !access.accepts(accessEpoch) ||
                    readGeneration !== generation ||
                    route !== location.href
                  )
                    return false;
                  const saved: unknown = await browser.runtime.sendMessage({
                    type: 'review-start-title',
                    id: event.id,
                    title,
                    basis,
                  });
                  if (!validStartTitleReviewToken(saved)) return false;
                  confirmedTitleToken = saved;
                  return true;
                },
              });
            }
            return;
          }
          if (event.resolutionPending || shownCompletionIds.has(event.id)) return;
          const mode =
            event.status === 'queued'
              ? 'scrobbling'
              : event.status === 'needs-confirmation'
                ? 'needs-review'
                : 'saved-local';
          shownCompletionIds.add(event.id);
          shownTrackingKeys.add(key);
          showingTracking = false;
          toast.show({
            ...toastOpts(
              mode,
              mode === 'needs-review'
                ? event.state.rawTitle
                : (event.resolved?.title ?? state.rawTitle),
            ),
            eventId: event.id,
            ...(mode === 'scrobbling' && Number.isFinite(event.undoUntil)
              ? { undoUntil: event.undoUntil }
              : {}),
          });
        };

        // A silent/restarting/mismatched worker cannot authorize a page notice.
        const extraction = getExtraction(state);
        void browser.runtime
          .sendMessage({
            type: 'heartbeat',
            receiptVersion: HEARTBEAT_RECEIPT_VERSION,
            captureDocumentNonce,
            state,
            ...(isFallback ? { fallbackRevision, fallbackNavigationEpoch } : {}),
            ...(extraction ? { extraction } : {}),
            ...(selectedPlayerIsPictureInPicture(state, document.pictureInPictureElement)
              ? { pip: true }
              : {}),
            ...(explicitReplay ? { explicitReplay: true } : {}),
          })
          .then(onReceipt, () => onReceipt(undefined))
          .catch(() => {});
      },
      isHidden: () => document.visibilityState === 'hidden',
      onScroll: (handler) => {
        window.addEventListener('scroll', handler, { passive: true });
        return () => window.removeEventListener('scroll', handler);
      },
      onVisibilityChange: (handler) => {
        document.addEventListener('visibilitychange', handler);
        window.addEventListener('popstate', handler);
        window.addEventListener('hashchange', handler);
        document.addEventListener('yt-navigate-finish', handler);
        document.addEventListener('playing', handler, true);
        document.addEventListener('pause', handler, true);
        document.addEventListener('ended', handler, true);
        document.addEventListener('enterpictureinpicture', handler, true);
        document.addEventListener('leavepictureinpicture', handler, true);
        document.addEventListener('seeking', handler, true);
        document.addEventListener('seeked', handler, true);
        document.addEventListener('waiting', handler, true);
        document.addEventListener('stalled', handler, true);
        const onMetadata = (event: Event) => {
          if (event.isTrusted && event.target instanceof HTMLVideoElement) {
            markPlaybackLoad(event.target);
          }
          handler();
        };
        document.addEventListener('loadedmetadata', onMetadata, true);
        return () => {
          document.removeEventListener('visibilitychange', handler);
          window.removeEventListener('popstate', handler);
          window.removeEventListener('hashchange', handler);
          document.removeEventListener('yt-navigate-finish', handler);
          document.removeEventListener('playing', handler, true);
          document.removeEventListener('pause', handler, true);
          document.removeEventListener('ended', handler, true);
          document.removeEventListener('enterpictureinpicture', handler, true);
          document.removeEventListener('leavepictureinpicture', handler, true);
          document.removeEventListener('seeking', handler, true);
          document.removeEventListener('seeked', handler, true);
          document.removeEventListener('waiting', handler, true);
          document.removeEventListener('stalled', handler, true);
          document.removeEventListener('loadedmetadata', onMetadata, true);
        };
      },
    });
    attachment.onDispose(stop);
    // Nuxt may replace a verification shell or hydrate reader images between timer ticks.
    // Observe only this dedicated reader host, coalesce mutations, and wake on a change
    // of route/readiness rather than on every page mutation.
    let readerWake: ReturnType<typeof setTimeout> | undefined;
    let readerSignature = '';
    const observer =
      location.origin === 'https://mangadex.org'
        ? new MutationObserver(() => {
            if (readerWake !== undefined) return;
            readerWake = setTimeout(() => {
              readerWake = undefined;
              const ready =
                location.pathname.startsWith('/chapter/') &&
                !!document.querySelector('.md--reader-header .reader--header-manga') &&
                !!document.querySelector('.md--reader-header .reader--meta.chapter') &&
                !!document.querySelector('.md--reader-pages .md--page img[src]');
              const signature = JSON.stringify([location.pathname, ready]);
              if (signature === readerSignature) return;
              readerSignature = signature;
              document.dispatchEvent(new Event('visibilitychange'));
            }, SCROLL_COALESCE_MS);
          })
        : undefined;
    observer?.observe(document.documentElement, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['src', 'class'],
    });
    attachment.onDispose(() => {
      generation++;
      observer?.disconnect();
      if (readerWake !== undefined) clearTimeout(readerWake);
      hideNotice();
    });
    const onPageHide = (event: PageTransitionEvent) => {
      if (event.persisted) {
        // Already-sent responses belong to the activation we are leaving.
        parked = true;
        fallbackNavigation.suspend();
        generation++;
        hideNotice();
        return;
      }
      attachment.dispose();
    };
    const resumeCachedPage = (event: PageTransitionEvent) => {
      if (event.persisted) {
        parked = false;
        fallbackNavigation.resume(location.href);
        document.dispatchEvent(new Event('visibilitychange'));
      }
    };
    window.removeEventListener('pagehide', onStartupHide);
    window.addEventListener('pagehide', onPageHide);
    attachment.onDispose(() => window.removeEventListener('pagehide', onPageHide));
    window.addEventListener('pageshow', resumeCachedPage);
    attachment.onDispose(() => window.removeEventListener('pageshow', resumeCachedPage));
  }),
});
