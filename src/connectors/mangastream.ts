import type { Connector, MediaState } from '../types';
import { readReadingState, type DocumentLike } from './generic-reading';
import { extractChapterFromUrl } from '../core/cms-templates';

/**
 * The MangaStream theme (also known as "MangaStream" or "MangaReader" clones)
 * typically exposes metadata via:
 * - Meta tags in the page head
 * - DOM structure with specific class names
 * - URL-based chapter extraction
 *
 * This connector targets the CMS template pattern, not specific domains.
 */
export const mangastream: Connector = {
  id: 'mangastream',
  kind: 'manga',
  matches: [],

  read(): MediaState | null {
    // Fallback: use DOM parsing with generic reading state
    const doc = document as unknown as DocumentLike;
    const state = readReadingState(doc, window.location.href, Date.now(), 0);

    if (!state) return null;

    // Override kind to manga
    state.kind = 'manga';

    // Try to extract chapter from URL
    // The helper returns null when the URL says nothing, so null is the value to test.
    const chapterFromUrl = extractChapterFromUrl(window.location.href);
    if (chapterFromUrl !== null) {
      state.chapter = chapterFromUrl;
    }

    // Also try to parse from the title/heading
    const titleMatch = state.rawTitle?.match(/ch(?:apter)?\s*(\d+(?:\.\d+)?)/i);
    const chapterFromTitle = titleMatch?.[1];
    if (chapterFromTitle !== undefined && state.chapter === undefined) {
      // ponytail: parseFloat preserves fractional chapters (e.g. 12.5)
      state.chapter = parseFloat(chapterFromTitle);
    }

    return state;
  },
};

/**
 * Read MangaStream state from a document-like object.
 * Used for testing and for sites where the global JS object is available.
 */
export function readMangaStreamState(
  doc: DocumentLike,
  url: string,
  now: number,
): MediaState | null {
  const state = readReadingState(doc, url, now, 0);
  if (!state) return null;

  state.kind = 'manga';

  // Try to extract chapter from URL
  const chapterFromUrl = extractChapterFromUrl(url);
  if (chapterFromUrl !== null) {
    state.chapter = chapterFromUrl;
  }

  // Also try to parse from the title/heading
  const titleMatch = state.rawTitle?.match(/ch(?:apter)?\s*(\d+(?:\.\d+)?)/i);
  const chapterFromTitle = titleMatch?.[1];
  if (chapterFromTitle !== undefined && state.chapter === undefined) {
    // ponytail: parseFloat for fractional chapters
    state.chapter = parseFloat(chapterFromTitle);
  }

  return state;
}
