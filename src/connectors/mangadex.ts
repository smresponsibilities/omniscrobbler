import type { Connector, MediaState } from '../types';
import {
  parseChapter,
  readReadingState,
  scrollDepth,
  type DocumentLike,
  type ScrollingDocumentLike,
} from './generic-reading';

export const mangadex: Connector = {
  id: 'mangadex',
  kind: 'manga',
  matches: ['*://mangadex.org/*'],
  read() {
    const doc = document as unknown as DocumentLike;
    return readMangaDexState(
      doc,
      location.href,
      Date.now(),
      scrollDepth(document as unknown as ScrollingDocumentLike),
    );
  },
};

export function readMangaDexState(
  doc: DocumentLike,
  url: string,
  now: number,
  scroll = 0,
): MediaState | null {
  let page: URL;
  try {
    page = new URL(url);
  } catch {
    return null;
  }
  // Own the whole origin so a series page cannot fall back to generic reading.
  if (!/^\/chapter\/[^/]+(?:\/|$)/.test(page.pathname)) return null;

  // A default Open Graph title may remain "MangaDex" while the SPA reader loads.
  const candidates = [
    doc.title,
    doc.querySelector('meta[property="og:title"]')?.getAttribute('content'),
    doc.querySelector('h1')?.textContent,
  ];
  const chapterMarker = /\b(?:ch(?:apter)?\.?\s*\d|c\d)/i;
  const bareChapter = /^(?:ch(?:apter)?\.?\s*\d+(?:\.\d+)?|c\d+(?:\.\d+)?)(?:\s*[:–-].*)?$/i;
  const title = candidates
    .map((value) => value?.replace(/\s*[-|]\s*MangaDex$/i, '').trim())
    .find((value) => value && chapterMarker.test(value) && !bareChapter.test(value));
  if (!title) return null;

  const state = readReadingState(doc, url, now, scroll);
  if (!state) return null;
  state.rawTitle = title;
  const chapter = parseChapter(title);
  delete state.chapter;
  if (chapter?.chapter !== undefined) state.chapter = chapter.chapter;
  state.connectorId = 'mangadex';
  state.kind = 'manga';
  return state;
}
