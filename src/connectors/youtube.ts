import type { Connector, MediaState } from '../types';
import { readVideoState, type DocumentLike } from './generic-video';
import { musicOrigin } from '../core/music-observation';
import { inheritPlayback } from '../core/playback-route';
import { readYouTubeMusic } from './youtube-music';

const TITLE_SELECTORS = [
  'h1.ytd-watch-metadata yt-formatted-string',
  '#title h1 yt-formatted-string',
  '#title h1',
];

function isWatchUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.pathname === '/watch') return Boolean(parsed.searchParams.get('v'));
    return /^\/(?:shorts|live)\/[A-Za-z0-9_-]+\/?$/.test(parsed.pathname);
  } catch {
    return false;
  }
}

/**
 * Pure YouTube state reader: ignores stale `og:title` across SPA video switches, skips ads,
 * and reads live watch-page title + `<video>` playback.
 */
export function readYouTubeState(doc: DocumentLike, url: string, now: number): MediaState | null {
  if (musicOrigin(url) || !isWatchUrl(url)) return null;
  if (doc.querySelector('#movie_player.ad-showing')) return null;

  const state = readVideoState(doc, url, now, true);
  if (!state) return null;

  let heading = '';
  for (const selector of TITLE_SELECTORS) {
    const text = doc.querySelector(selector)?.textContent?.trim();
    if (text) {
      heading = text;
      break;
    }
  }
  const cleanedDocTitle = doc.title.replace(/\s*-\s*YouTube$/i, '').trim();
  const rawTitle = heading || cleanedDocTitle || state.rawTitle;
  if (!rawTitle) return null;

  return inheritPlayback(state, {
    ...state,
    connectorId: 'youtube',
    kind: 'movie',
    rawTitle,
  });
}

export const youtube: Connector = {
  id: 'youtube',
  kind: 'movie',
  matches: ['*://*.youtube.com/*'],
  read() {
    if (musicOrigin(location.href))
      return readYouTubeMusic(
        document,
        location.href,
        Date.now(),
        navigator.mediaSession?.metadata,
      );
    return readYouTubeState(document as unknown as DocumentLike, location.href, Date.now());
  },
};
