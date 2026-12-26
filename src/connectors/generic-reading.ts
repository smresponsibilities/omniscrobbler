import { renderedPlayerArea } from '../core/player-visual-evidence';
import type { Connector, MediaState } from '../types';

/**
 * The loose structural view of page elements the generic reading connector needs.
 */
export interface DocumentLike {
  title: string;
  querySelector(
    selectors: string,
  ): { getAttribute(name: string): string | null; textContent?: string | null } | null;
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
  /\bch(?:apter)?[\s.-]*(\d+(?:\.\d+)?)/i,
  /\bc(\d+(?:\.\d+)?)/i,
  /\b(?:episode|ep)[\s.-]*(\d+(?:\.\d+)?)/i,
  /(?:^|[/\-_#])(\d+(?:\.\d+)?)/,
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

export interface PageCounter {
  page: number;
  pages: number;
}

/** Only explicit complete counters count; malformed or partial text is ignored. */
const PAGE_COUNTER_SELECTORS = [
  '[data-page-current][data-page-total]',
  '.page-counter',
  '.page-indicator',
  '.pagination-status',
  '.reader--meta.page',
];

export function readPageCounter(doc: DocumentLike): PageCounter | undefined {
  for (const selector of PAGE_COUNTER_SELECTORS) {
    const element = doc.querySelector(selector);
    if (!element) continue;
    const current = element.getAttribute('data-page-current');
    const total = element.getAttribute('data-page-total');
    const raw =
      current !== null || total !== null
        ? `${current ?? ''}/${total ?? ''}`
        : (element.textContent ?? '');
    const match = /^\s*(?:(?:Page|Pg\.?|p\.?)\s*)?(\d+)\s*(?:\/|of)\s*(\d+)\s*$/i.exec(raw);
    if (!match) continue;
    const page = Number(match[1]);
    const pages = Number(match[2]);
    if (!Number.isSafeInteger(page) || !Number.isSafeInteger(pages) || page < 1 || pages < page)
      continue;
    return { page, pages };
  }
  return undefined;
}

export function readReadingState(
  doc: DocumentLike,
  url: string,
  now: number,
  scrollDepth: number,
): MediaState | null {
  if (
    !Number.isSafeInteger(now) ||
    now < 0 ||
    !Number.isFinite(scrollDepth) ||
    scrollDepth < 0 ||
    scrollDepth > 1
  )
    return null;
  const ogTitle = doc.querySelector('meta[property="og:title"]')?.getAttribute?.('content') ?? null;
  const heading = doc.querySelector('h1')?.textContent?.trim() ?? null;
  const rawTitle = [ogTitle, heading, doc.title].find((title) => title?.trim())?.trim();
  if (!rawTitle) return null;

  let path = url;
  try {
    path = new URL(url).pathname;
  } catch {
    return null;
  }
  // An opaque UUID is not a chapter number; use a real numeric chapter marker or heading.
  const opaque = /(?:^|\/)[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:\/|$)/i;
  const explicitPath =
    /(?:^|[/_-])(?:chapter|ch|episode|ep)[/_.-]*(\d+(?:\.\d+)?)(?=$|[/_-])/i.exec(path);
  const explicitTitle = CHAPTER_PATTERNS.slice(0, 3)
    .map((pattern) => pattern.exec(rawTitle))
    .find(Boolean);
  const number = Number((opaque.test(path) ? undefined : explicitPath?.[1]) ?? explicitTitle?.[1]);
  const chapter = Number.isFinite(number) && number > 0 ? { chapter: number } : null;
  // A verified page counter overrides scroll depth as reading progress.
  const counter = readPageCounter(doc);
  const progress = counter ? counter.page / counter.pages : scrollDepth;

  return {
    connectorId: 'generic-reading',
    kind: 'novel',
    url,
    rawTitle,
    ...(chapter ? { chapter: chapter.chapter } : {}),
    ...(counter ? { page: counter.page, pages: counter.pages } : {}),
    progress,
    paused: false,
    capturedAt: now,
  };
}

/** The scrolling shape of a real document, and what a test double has to provide. */
export interface ScrollingDocumentLike {
  scrollingElement?: {
    scrollTop?: number;
    scrollHeight?: number;
    clientHeight?: number;
  } | null;
  documentElement?: {
    scrollTop?: number;
    scrollHeight?: number;
    clientHeight?: number;
  } | null;
  body?: { scrollTop?: number; scrollHeight?: number; clientHeight?: number } | null;
}

/**
 * Share of the page scrolled through; the `progress` the reading scrobble rule measures, see
 * ARCHITECTURE.md section 5. A document with no measurable height (the test harness, a page that
 * has not laid out yet) reads as 0, so the tracker waits rather than counting it as read. A page
 * shorter than the viewport is entirely visible, which is 1.
 */
export function scrollDepth(doc: ScrollingDocumentLike): number {
  const root = doc.scrollingElement ?? doc.documentElement ?? doc.body;
  const winScroll =
    typeof globalThis.window !== 'undefined' && typeof globalThis.window.scrollY === 'number'
      ? globalThis.window.scrollY
      : 0;
  const scrolled =
    root?.scrollTop !== undefined && root.scrollTop !== 0
      ? root.scrollTop
      : Math.max(doc.documentElement?.scrollTop ?? 0, doc.body?.scrollTop ?? 0, winScroll);
  const height = root?.scrollHeight ?? 0;
  const winHeight =
    typeof globalThis.window !== 'undefined' && typeof globalThis.window.innerHeight === 'number'
      ? globalThis.window.innerHeight
      : 0;
  const viewport = root?.clientHeight || winHeight;
  if (height <= viewport) return height > 0 ? 1 : 0;
  return Math.min(1, Math.max(0, (scrolled + viewport) / height));
}

// A generic fallback must not equate arbitrary paragraphs, a description, or a gallery
// with consumption. Reader selectors are conservative hints, not site certification.
export function hasReaderContent(doc: DocumentLike, url: string, mangaOnly = false): boolean {
  let path: string;
  try {
    path = new URL(url).pathname;
  } catch {
    return false;
  }
  if (
    !/(?:^|[/_-])(?:chapter|chapters|episode|episodes|read|reader|view|viewer)(?:[/_-]|\d|$)/i.test(
      path,
    )
  ) {
    return false;
  }
  const panels = doc.querySelectorAll(
    '#reader img[src], #chapter-content img[src], .reading-content img[src], .reader-content img[src], .chapter-content img[src], #comic img[src], #_imageList img[src]',
  );
  if (panels.length > 0) return true;
  if (mangaOnly) return false;
  const text = doc
    .querySelector(
      '#chapter-content, .chapter-content, #chapter[data-chapter], [data-reader-content], .reader-content, .reading-content',
    )
    ?.textContent?.trim();
  return Boolean(text && text.length >= 80);
}

/** Measure the reader surface rather than comments, footers or the full document. */
export function readerViewportProgress(
  rect: { top: number; bottom: number; height: number },
  viewport: number,
  scroll?: { scrollTop: number; scrollHeight: number; clientHeight: number },
): { progress: number; visible: boolean } {
  if (
    !Number.isFinite(viewport) ||
    viewport <= 0 ||
    !Number.isFinite(rect.height) ||
    rect.height <= 0 ||
    !Number.isFinite(rect.top) ||
    !Number.isFinite(rect.bottom) ||
    rect.bottom <= 0 ||
    rect.top >= viewport
  ) {
    return { progress: 0, visible: false };
  }
  const visibleBottom = Math.min(viewport, rect.bottom);
  const fraction = (visibleBottom - rect.top) / rect.height;
  const depth =
    scroll && scroll.scrollHeight > scroll.clientHeight && scroll.clientHeight > 0
      ? (scroll.scrollTop + Math.min(scroll.clientHeight, visibleBottom - Math.max(0, rect.top))) /
        scroll.scrollHeight
      : fraction;
  return {
    progress: Number.isFinite(depth) ? Math.max(0, Math.min(1, depth)) : 0,
    visible: true,
  };
}

/** Apply the native rendered-box check before using chapter layout as reading evidence. */
export function renderedReaderProgress(
  reader: HTMLElement,
  view: Pick<Window, 'getComputedStyle' | 'innerHeight' | 'innerWidth'>,
): { progress: number; visible: boolean } {
  if (!renderedPlayerArea(reader) || reader.closest('[hidden], [aria-hidden="true"]'))
    return { progress: 0, visible: false };
  const style = view.getComputedStyle(reader);
  if (
    style.display === 'none' ||
    style.visibility !== 'visible' ||
    style.opacity === '0' ||
    style.contentVisibility === 'hidden'
  )
    return { progress: 0, visible: false };
  const box = reader.getBoundingClientRect();
  if (box.right <= 0 || box.left >= view.innerWidth) return { progress: 0, visible: false };
  const scroll = /^(auto|scroll)$/.test(style.overflowY) ? reader : undefined;
  return readerViewportProgress(box, view.innerHeight, scroll);
}

export function currentReaderProgress(
  selector = '#reader, #chapter-content, .reading-content, .reader-content, .chapter-content, #chapter[data-chapter], [data-reader-content], #comic, #_imageList',
): { progress: number; visible: boolean } {
  const reader = document.querySelector<HTMLElement>(selector);
  return reader ? renderedReaderProgress(reader, window) : { progress: 0, visible: false };
}

/** Require a decoded, visible panel; lazy URLs and broken images are not reading evidence. */
export function hasVisibleLoadedPanel(selector: string): boolean {
  for (const image of document.querySelectorAll<HTMLImageElement>(selector)) {
    if (
      !image.complete ||
      image.naturalWidth <= 0 ||
      image.naturalHeight <= 0 ||
      !renderedPlayerArea(image)
    )
      continue;
    const rect = image.getBoundingClientRect();
    if (
      rect.width > 0 &&
      rect.height > 0 &&
      rect.bottom > 0 &&
      rect.top < window.innerHeight &&
      rect.right > 0 &&
      rect.left < window.innerWidth
    ) {
      const style = getComputedStyle(image);
      if (style.visibility !== 'visible' || style.display === 'none' || style.opacity === '0')
        continue;
      let top = Math.max(0, rect.top);
      let bottom = Math.min(window.innerHeight, rect.bottom);
      let left = Math.max(0, rect.left);
      let right = Math.min(window.innerWidth, rect.right);
      for (let parent = image.parentElement; parent; parent = parent.parentElement) {
        const ancestor = getComputedStyle(parent);
        if (ancestor.display === 'none' || ancestor.opacity === '0') {
          bottom = top;
          break;
        }
        if (
          /^(auto|scroll|hidden|clip|overlay)$/.test(ancestor.overflowX) ||
          /^(auto|scroll|hidden|clip|overlay)$/.test(ancestor.overflowY)
        ) {
          const bounds = parent.getBoundingClientRect();
          if (/^(auto|scroll|hidden|clip|overlay)$/.test(ancestor.overflowX)) {
            left = Math.max(left, bounds.left);
            right = Math.min(right, bounds.right);
          }
          if (/^(auto|scroll|hidden|clip|overlay)$/.test(ancestor.overflowY)) {
            top = Math.max(top, bounds.top);
            bottom = Math.min(bottom, bounds.bottom);
          }
        }
        if (bottom <= top || right <= left) break;
      }
      if (bottom > top && right > left) return true;
    }
  }
  return false;
}

export const genericReading: Connector = {
  id: 'generic-reading',
  kind: 'novel',
  matches: [],
  read() {
    const doc = document as unknown as DocumentLike;
    if (!hasReaderContent(doc, location.href, this.kind === 'manga')) return null;
    const { progress, visible } = currentReaderProgress();
    const state = readReadingState(doc, location.href, Date.now(), progress);
    return state ? { ...state, paused: !visible } : null;
  },
};
