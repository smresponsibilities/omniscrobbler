import type { Connector, MediaState } from '../types';
import {
  parseChapter,
  readReadingState,
  scrollDepth,
  type DocumentLike,
  type ScrollingDocumentLike,
} from './generic-reading';

/**
 * Web novel connector for Royal Road (and its `.royalroadl.com` alias).
 *
 * Overrides two things the generic reading read gets wrong here:
 * 1. Royal Road chapter URLs end in the chapter's *database id*
 *    (`/fiction/12345/slug/chapter/1399402/the-deep`), which is not a chapter number and is far
 *    larger than one. The generic read would report that id as the chapter, so the number is
 *    taken from the page's own heading instead.
 * 2. Progress is scroll depth over the chapter text, which is what the reading rule in
 *    ARCHITECTURE.md section 5 measures.
 */
export const royalRoad: Connector = {
  id: 'royal-road',
  kind: 'novel',
  matches: ['*://*.royalroad.com/*', '*://*.royalroadl.com/*'],
  read() {
    return readRoyalRoadState(
      document as unknown as DocumentLike,
      location.href,
      Date.now(),
      scrollDepth(document as unknown as ScrollingDocumentLike),
    );
  },
};

/**
 * Ordered fallbacks for the chapter heading, most specific first. Royal Road renders the chapter
 * title as the page's `h1` ("Chapter 42: The Deep"); the generic read's own chapter parse over the
 * *title* text is the last fallback, and a number is never taken from the URL here.
 */
const CHAPTER_HEADING_SELECTORS = ['h1', '.chapter-title', '#chapter-content h1'];

function chapterFrom(doc: DocumentLike, rawTitle: string): number | undefined {
  for (const selector of CHAPTER_HEADING_SELECTORS) {
    const text = doc.querySelector(selector)?.textContent?.trim();
    const parsed = text ? parseChapter(text) : null;
    if (parsed?.chapter !== undefined) return parsed.chapter;
  }
  return parseChapter(rawTitle)?.chapter ?? parseChapter(doc.title)?.chapter;
}

/** Pure read: generic reading title/kind with Royal Road's chapter number and scroll depth. */
export function readRoyalRoadState(
  doc: DocumentLike,
  url: string,
  now: number,
  progress: number,
): MediaState | null {
  try {
    if (!/^\/fiction\/\d+\/[^/]+\/chapter\/\d+(?:\/|$)/.test(new URL(url).pathname)) return null;
  } catch {
    return null;
  }
  if (!doc.querySelector('.chapter-content, #chapter-content')) return null;
  const base = readReadingState(doc, url, now, progress);
  if (!base) return null;

  const chapter = chapterFrom(doc, base.rawTitle);
  // The base read may have parsed the URL's chapter *id*; that field is dropped, never kept.
  const { chapter: _fromGenericRead, ...rest } = base;
  return {
    ...rest,
    connectorId: 'royal-road',
    kind: 'novel',
    ...(chapter !== undefined ? { chapter } : {}),
    progress,
  };
}
