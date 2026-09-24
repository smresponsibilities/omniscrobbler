import type { Connector, MediaState } from '../types';
import { readReadingState, type DocumentLike } from './generic-reading';

/** Extract chapter ID from Toonily URL (e.g., https://toonily.com/tower-of-sky/chapter-15 -> 15) */
function extractToonilyChapterId(url: string): number | null {
  const match = /chapter-?(\d+(?:\.\d+)?)/i.exec(url);
  return match ? Number(match[1]) : null;
}

export const toonily: Connector = {
  id: 'toonily',
  kind: 'manga',
  matches: ['https://toonily.com/*'],
  read() {
    const doc = document as unknown as DocumentLike;
    const state = readReadingState(doc, location.href, Date.now(), 0);
    if (!state) return null;
    state.kind = 'manga';
    // Capture the chapter ID from the URL to skip resolution
    const chapterId = extractToonilyChapterId(location.href);
    if (chapterId !== null) {
      // ponytail: MediaState has no id field yet; keep the chapter ID on the state for a future resolver shortcut.
      (state as any).chapterId = chapterId;
    }
    return state;
  },
};

export function readToonilyState(doc: DocumentLike, url: string, now: number): MediaState | null {
  const state = readReadingState(doc, url, now, 0);
  if (!state) return null;
  state.connectorId = 'toonily';
  state.kind = 'manga';
  // Capture the chapter ID from the URL to skip resolution
  const chapterId = extractToonilyChapterId(url);
  if (chapterId !== null) {
    // ponytail: MediaState has no id field yet; keep the chapter ID on the state for a future resolver shortcut.
    (state as any).chapterId = chapterId;
  }
  return state;
}
