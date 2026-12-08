import type { Connector, MediaState } from '../types';
import {
  parseChapter,
  readReadingState,
  scrollDepth,
  type DocumentLike,
  type ScrollingDocumentLike,
} from './generic-reading';

/**
 * Fanfiction connector for Archive of Our Own.
 *
 * The generic reading read already handles the work title (Open Graph) and the progress number;
 * this connector adds the two things only AO3 has:
 * 1. The author byline, `a[rel="author"]`, which the resolver has no other source for.
 * 2. The chapter number. AO3 URLs carry the *chapter id* (`/works/12345/chapters/67890`), not a
 *    chapter number, so the number comes from the chapter heading AO3 renders
 *    (`#chapters .chapter .heading`, text "Chapter 3").
 */
export const ao3: Connector = {
  id: 'ao3',
  kind: 'novel',
  matches: ['*://*.archiveofourown.org/*'],
  read() {
    return readAo3State(
      document as unknown as DocumentLike,
      location.href,
      Date.now(),
      scrollDepth(document as unknown as ScrollingDocumentLike),
    );
  },
};

/** Ordered fallbacks for the chapter heading; the title text is the last resort. */
const CHAPTER_HEADING_SELECTORS = [
  '#chapters .chapter .heading',
  '#chapters .heading',
  '#chapters h2',
];

const BYLINE_SELECTORS = ['a[rel="author"]', '.byline a', 'h2.title a'];

function firstText(doc: DocumentLike, selectors: readonly string[]): string | undefined {
  for (const selector of selectors) {
    const text = doc.querySelector(selector)?.textContent?.trim();
    if (text) return text;
  }
  return undefined;
}

/**
 * Pure read for one AO3 page: work title, author and chapter plus the reading progress number.
 *
 * `// ponytail: the first chapter heading on the page; the "entire work" view renders every`
 * `chapter and is read as its first one. Upgrade path: pick the heading of the chapter currently`
 * `in view when that view turns out to matter.`
 */
export function readAo3State(
  doc: DocumentLike,
  url: string,
  now: number,
  progress: number,
): MediaState | null {
  // A search result, work listing or login page is not a reading session.
  try {
    if (!/^\/works\/\d+(?:\/chapters\/\d+)?\/?$/.test(new URL(url).pathname)) return null;
  } catch {
    return null;
  }
  if (!doc.querySelector('#chapters .userstuff, #chapters.userstuff')) return null;
  const base = readReadingState(doc, url, now, progress);
  if (!base) return null;

  const byline = firstText(doc, BYLINE_SELECTORS);
  // AO3 renders the byline link as the author's name; drop a leading "by" when a skin adds one.
  const creator = byline?.replace(/^by\s+/i, '');

  const heading = firstText(doc, CHAPTER_HEADING_SELECTORS);
  const chapter =
    (heading ? parseChapter(heading) : null)?.chapter ?? parseChapter(base.rawTitle)?.chapter;

  // The base read parses a chapter out of the URL, which on AO3 is a chapter id.
  const { chapter: _fromGenericRead, ...rest } = base;
  return {
    ...rest,
    connectorId: 'ao3',
    kind: 'novel',
    ...(chapter !== undefined ? { chapter } : {}),
    ...(creator ? { creator } : {}),
    progress,
  };
}
