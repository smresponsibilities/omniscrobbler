import type { Connector, MediaState } from '../types';
import { readReadingState, currentReaderProgress, type DocumentLike } from './generic-reading';
import {
  BOOK_TEMPLATES,
  hasBookReader,
  isBookDocument,
  readBookMetadata,
} from '../core/book-templates';

/**
 * Template connector for general book sites (Goodreads, The StoryGraph, BookBub, Open Library,
 * Hardcover, LibraryThing; the list is data in `src/core/book-templates.ts`).
 *
 * It carries no match patterns on purpose: the sites it covers are catalogues rather than a CMS
 * theme, and the page's own metadata (schema.org `Book` JSON-LD or `og:type=books.book`) is a
 * better claim than a domain list that ages. `isBookPage` is the probe the registry uses, so this
 * connector is reachable without a pattern (CS-061's rule for pattern-less connectors).
 *
 * Book metadata identifies a work, not consumption. Only an actual reader surface may
 * provide a progress observation; catalog descriptions and reviews cannot do so.
 */
export const bookTemplate: Connector = {
  id: 'book-template',
  kind: 'novel',
  matches: [],
  read() {
    const { progress, visible } = currentReaderProgress();
    const state = readBookState(
      document as unknown as DocumentLike,
      location.href,
      Date.now(),
      progress,
    );
    return state ? { ...state, paused: !visible } : null;
  },
};

/** Site patterns the book template can be granted for, for the options page's site list. */
export const bookTemplateMatches: readonly string[] = BOOK_TEMPLATES.flatMap(
  (template) => template.matches,
);

/** Meta-tag content for one selector, as the loose document shape reports it. */
function metaContent(doc: DocumentLike, selectors: string): string | null {
  return doc.querySelector(selectors)?.getAttribute('content') ?? null;
}

/** The text of every JSON-LD block on the page; a missing `textContent` counts as empty. */
function jsonLdBlocks(doc: DocumentLike): string[] {
  return Array.from(doc.querySelectorAll('script[type="application/ld+json"]'))
    .map((script) => script.textContent ?? '')
    .filter((block) => block.trim() !== '');
}

/**
 * The page's book signal, for the registry probe. Reads the same inputs `readBookState` reads, so
 * a page this claims is a page the connector can actually parse.
 */
export function isBookPage(doc: DocumentLike): boolean {
  return isBookDocument(bookInput(doc));
}

function bookInput(doc: DocumentLike) {
  return {
    jsonLd: jsonLdBlocks(doc),
    ogType: metaContent(doc, 'meta[property="og:type"]'),
    ogTitle: metaContent(doc, 'meta[property="og:title"]'),
    author:
      metaContent(doc, 'meta[name="author"]') ??
      metaContent(doc, 'meta[property="books:author"]') ??
      metaContent(doc, 'meta[property="og:book:author"]'),
    title: doc.title,
  };
}

/**
 * Pure read: a book page's title and author from its own metadata, with the chapter and progress
 * the generic reading read already knows how to compute. Returns null when the page is not about a
 * book at all; a connector never guesses (docs/CONNECTORS.md section 2).
 */
export function readBookState(
  doc: DocumentLike,
  url: string,
  now: number,
  progress: number,
): MediaState | null {
  if (!hasBookReader(doc)) return null;
  const metadata = readBookMetadata(bookInput(doc));
  if (!metadata) return null;

  const reading = readReadingState(doc, url, now, progress);
  return {
    connectorId: 'book-template',
    kind: 'novel',
    url,
    rawTitle: metadata.title,
    ...(metadata.author ? { creator: metadata.author } : {}),
    ...(metadata.year ? { year: metadata.year } : {}),
    ...(reading?.chapter !== undefined ? { chapter: reading.chapter } : {}),
    ...(reading?.page !== undefined ? { page: reading.page } : {}),
    ...(reading?.pages !== undefined ? { pages: reading.pages } : {}),
    progress: reading?.progress ?? progress,
    paused: false,
    capturedAt: now,
  };
}
