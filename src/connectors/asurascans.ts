import type { Connector, MediaState } from '../types';
import { readReadingState, type DocumentLike } from './generic-reading';

/** Extract chapter ID from AsuraScans URL (e.g., https://asurascans.com/chapter/15/ -> 15) */
function extractAsuraScansChapterId(url: string): number | null {
  const match = /\/chapter\/(\d+(?:\.\d+)?)\/?$/.exec(url);
  return match ? Number(match[1]) : null;
}

export const asurascans: Connector = {
  id: 'asurascans',
  kind: 'manga',
  matches: ['https://asurascans.com/chapter/*'],
  read() {
    const doc = document as unknown as DocumentLike;
    const state = readReadingState(doc, location.href, Date.now(), 0);
    if (!state) return null;
    state.kind = 'manga';
    // Capture the chapter ID from the URL to skip resolution
    const chapterId = extractAsuraScansChapterId(location.href);
    if (chapterId !== null) {
      // ponytail: MediaState has no id field yet; keep the chapter ID on the state for a future resolver shortcut.
      (state as any).chapterId = chapterId;
    }
    return state;
  },
};

export function readAsuraScansState(
  doc: DocumentLike,
  url: string,
  now: number,
): MediaState | null {
  const state = readReadingState(doc, url, now, 0);
  if (!state) return null;
  state.connectorId = 'asurascans';
  state.kind = 'manga';
  // Capture the chapter ID from the URL to skip resolution
  const chapterId = extractAsuraScansChapterId(url);
  if (chapterId !== null) {
    // ponytail: MediaState has no id field yet; keep the chapter ID on the state for a future resolver shortcut.
    (state as any).chapterId = chapterId;
  }
  return state;
}
