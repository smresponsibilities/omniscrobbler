import type { Connector, MediaState } from '../types';
import {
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

  // Both captured reader DOMs contain a real series link, chapter metadata and page images.
  // A title or a chapter-shaped URL alone is not evidence of readable content.
  const series = doc.querySelector('.md--reader-header .reader--header-manga')?.textContent?.trim();
  const position = doc
    .querySelector('.md--reader-header .reader--meta.chapter')
    ?.textContent?.trim();
  const image = doc.querySelector('.md--reader-pages .md--page img[src]');
  if (!series || !position || !image) return null;
  const chapter = /\bch(?:apter)?\.?\s*(\d+(?:\.\d+)?)/i.exec(position);
  const number = chapter ? Number(chapter[1]) : undefined;
  const title = chapter ? `${series} - Chapter ${number}` : `${series} - ${position}`;
  // Paged mode may fit entirely in the viewport even on the first page.
  const pageText = doc.querySelector('.md--reader-header .reader--meta.page')?.textContent ?? '';
  const pages = /(?:Pg\.?|Page)\s*(\d+)\s*\/\s*(\d+)/i.exec(pageText);
  if (pages) {
    const current = Number(pages[1]);
    const total = Number(pages[2]);
    if (current < 1 || total < current) return null;
    scroll = current / total;
  }

  const state = readReadingState(doc, url, now, scroll);
  if (!state) return null;
  state.rawTitle = title;
  delete state.chapter;
  if (number !== undefined) state.chapter = number;
  state.connectorId = 'mangadex';
  state.kind = 'manga';
  return state;
}
