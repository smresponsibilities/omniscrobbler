import type { Connector, MediaState } from '../types';

/**
 * The loose structural view of page elements the generic reading connector needs.
 */
export interface DocumentLike {
  title: string;
  querySelector(selectors: string): { getAttribute(name: string): string | null } | null;
  querySelectorAll(selectors: string): ArrayLike<{
    textContent?: string | null;
    getBoundingClientRect(): { width: number; height: number };
  }>;
}

/** A chapter marker as parsed from a URL or page heading. */
export interface ChapterInfo {
  chapter?: number;
}

/** Ordered chapter regexes. First match wins. */
const CHAPTER_PATTERNS: RegExp[] = [
  /\bch(?:apter)?[\s.\-]*(\d+(?:\.\d+)?)/i,
  /\bc(\d+(?:\.\d+)?)/i,
  /\b(?:episode|ep)[\s.\-]*(\d+(?:\.\d+)?)/i,
  /(?:^|[\/\-_#])(\d+(?:\.\d+)?)/,
];

export function parseChapter(text: string): ChapterInfo | null {
  for (const pattern of CHAPTER_PATTERNS) {
    const match = pattern.exec(text);
    if (match?.[1]) {
      const n = Number(match[1]);
      if (Number.isFinite(n) && n > 0) return { chapter: n };
    }
  }
  return null;
}

export function readReadingState(
  doc: DocumentLike,
  url: string,
  now: number,
  scrollDepth: number,
): MediaState | null {
  const ogTitle = doc.querySelector('meta[property="og:title"]')?.getAttribute?.('content') ?? null;
  const heading = doc.querySelector('h1')?.textContent?.trim() ?? null;
  const rawTitle = ogTitle ?? heading ?? doc.title;
  if (!rawTitle) return null;

  const chapter = parseChapter(url) ?? parseChapter(rawTitle);
  const title = chapter
    ? rawTitle.replace(/[\s\-_:]*#?\s*ch(?:apter)?[\s.\-]*\d+(?:\.\d+)?$/i, '').trim()
    : rawTitle;

  return {
    connectorId: 'generic-reading',
    kind: 'novel',
    url,
    rawTitle,
    ...(chapter ? { chapter: chapter.chapter } : {}),
    progress: scrollDepth,
    paused: false,
    capturedAt: now,
  };
}

export const genericReading: Connector = {
  id: 'generic-reading',
  kind: 'novel',
  matches: [],
  read() {
    return readReadingState(
      document as unknown as DocumentLike,
      location.href,
      Date.now(),
      0,
    );
  },
};