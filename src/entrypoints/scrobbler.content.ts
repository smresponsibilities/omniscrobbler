import { browser } from 'wxt/browser';
import { pickConnector, type DocumentLike } from '../connectors';
import { originPattern } from '../core/site-toggle';
import { markLastRead } from '../core/last-read';
import type { Connector, MediaState } from '../types';

const TICK_MS = 10_000;
const HIDE_LIMIT_MS = 5 * 60_000;

export interface HeartbeatDeps {
  connector: Connector;
  send(state: MediaState): void;
  isHidden(): boolean;
  /** Register a handler for the document visibilitychange event; returns an unsubscribe. */
  onVisibilityChange(handler: () => void): () => void;
  onError?(error: unknown): void;
}

/**
 * Heartbeat engine shared by every connector: poll read() every 10 seconds and on
 * visibilitychange, forward each non-null state to the background, survive a throwing
 * connector, and stop for good after five continuously hidden minutes.
 */
export function startHeartbeats(deps: HeartbeatDeps): () => void {
  let stopped = false;
  let hiddenAt: number | null = null;

  const reportError =
    deps.onError ?? ((error: unknown) => console.error('[scrobbler] read failed', error));

  function tick(): void {
    if (stopped) return;
    if (deps.isHidden()) {
      if (hiddenAt === null) {
        hiddenAt = Date.now();
      } else if (Date.now() - hiddenAt > HIDE_LIMIT_MS) {
        stopAll();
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
    if (state !== null) {
      deps.send(state);
    }
  }

  const timer = setInterval(tick, TICK_MS);
  const unsubscribeVisibility = deps.onVisibilityChange(() => {
    if (!stopped) tick();
  });

  function stopAll(): void {
    stopped = true;
    clearInterval(timer);
    unsubscribeVisibility();
  }

  return stopAll;
}

export default defineContentScript({
  registration: 'runtime',
  main() {
    // The structural casts keep DOM types out of the registry module; document and window
    // satisfy these shapes at runtime. window is what a CMS theme announces itself on.
    const connector = pickConnector(
      location.href,
      document as unknown as DocumentLike,
      undefined,
      window as unknown as Record<string, unknown>,
    );
    if (!connector) return;
    startHeartbeats({
      connector,
      send: (state) => {
        // Fire-and-forget heartbeat; an absent or restarting worker must not throw here.
        void browser.runtime.sendMessage({ type: 'heartbeat', state }).catch(() => {});
        // Written by this page itself so the options page sees breakage without asking it.
        void markLastRead(originPattern(location.href), Date.now()).catch(() => {});
      },
      isHidden: () => document.visibilityState === 'hidden',
      onVisibilityChange: (handler) => {
        document.addEventListener('visibilitychange', handler);
        return () => document.removeEventListener('visibilitychange', handler);
      },
    });
  },
});
