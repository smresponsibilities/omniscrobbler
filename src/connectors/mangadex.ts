import type { Connector, MediaState } from '../types';
import { readReadingState, type DocumentLike } from './generic-reading';

/** Extract chapter ID from MangaDex URL (e.g., https://mangadex.org/chapter/12.5/ -> 12.5) */
function extractMangaDexChapterId(url: string): number | null {
  const match = /\/chapter\/(\d+(?:\.\d+)?)\/?$/.exec(url);
  return match ? Number(match[1]) : null;
}

export const mangadex: Connector = {
  id: 'mangadex',
  kind: 'manga',
  matches: ['*://mangadex.org/chapter/*'],
  read() {
    const doc = document as unknown as DocumentLike;
    const state = readReadingState(doc, location.href, Date.now(), 0);
    if (!state) return null;
    state.kind = 'manga';
    // Capture the chapter ID from the URL to skip resolution
    const chapterId = extractMangaDexChapterId(location.href);
    if (chapterId !== null) {
      // ponytail: MediaState has no id field yet; keep the chapter ID on the state for a future resolver shortcut.
      (state as any).chapterId = chapterId;
    }
    return state;
  },
};

export function readMangaDexState(doc: DocumentLike, url: string, now: number): MediaState | null {
  const state = readReadingState(doc, url, now, 0);
  if (!state) return null;
  state.connectorId = 'mangadex';
  state.kind = 'manga';
  // Capture the chapter ID from the URL to skip resolution
  const chapterId = extractMangaDexChapterId(url);
  if (chapterId !== null) {
    // Add the chapter ID as a custom property for the resolver to use
    (state as any).chapterId = chapterId;
  }
  return state;
}
