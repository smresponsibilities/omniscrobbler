// Fixture-based tests for the generic reading connector, per CS-027's acceptance list.
// Fixtures pin the markup (chapter detection in URL/heading); scroll depth is assigned
// onto parsed elements the way a browser would report it.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { parseHTML } from 'linkedom';
import {
  currentReaderProgress,
  hasReaderContent,
  parseChapter,
  readerViewportProgress,
  readReadingState,
  scrollDepth,
  type DocumentLike,
} from './generic-reading';

function loadFixture(name: string): {
  doc: DocumentLike;
} {
  const html = readFileSync(join(process.cwd(), 'test/fixtures', name), 'utf8');
  const { document } = parseHTML(html);
  const doc: DocumentLike = {
    get title() {
      return document.querySelector('title')?.textContent ?? '';
    },
    querySelector: ((selectors: string) =>
      document.querySelector(selectors)) as DocumentLike['querySelector'],
    querySelectorAll: ((selectors: string) =>
      document.querySelectorAll(selectors)) as unknown as DocumentLike['querySelectorAll'],
  };
  return { doc };
}

describe('generic-reading chapter parsing', () => {
  it.each([
    ['Chapter 1: Beginning', 1],
    ['chapter 2: The Journey', 2],
    ['Ch. 3.5: Halfway There', 3.5],
    ['Vol. 2 Ch. 12: The Fight', 12],
    ['#456: The End', 456],
    ['/manga/series/789/chapter/', 789],
    ['Episode 10: Finale', 10],
    ['ep 11.5: Special', 11.5],
  ])('extracts chapter %i from "%s"', (text, expected) => {
    expect(parseChapter(text)).toEqual({ chapter: expected });
  });
});

it('returns null for text without chapter pattern', () => {
  expect(parseChapter('Just a regular title')).toBeNull();
  expect(parseChapter('Chapter 0: Zero')).toBeNull(); // chapter must be > 0
  expect(parseChapter('')).toBeNull();
});

describe('scrollDepth', () => {
  it('reports the visible share of a long page', () => {
    expect(
      scrollDepth({ documentElement: { scrollTop: 0, scrollHeight: 2000, clientHeight: 1000 } }),
    ).toBe(0.5);
    expect(
      scrollDepth({ documentElement: { scrollTop: 1000, scrollHeight: 2000, clientHeight: 1000 } }),
    ).toBe(1);
  });

  it('treats a page shorter than the viewport as read, and an unmeasurable one as not started', () => {
    expect(
      scrollDepth({ documentElement: { scrollTop: 0, scrollHeight: 400, clientHeight: 900 } }),
    ).toBe(1);
    expect(scrollDepth({})).toBe(0);
    expect(
      scrollDepth({ documentElement: { scrollTop: 0, scrollHeight: 0, clientHeight: 0 } }),
    ).toBe(0);
  });

  it('clamps overscroll and rubber-banding into 0..1', () => {
    expect(
      scrollDepth({ documentElement: { scrollTop: -200, scrollHeight: 2000, clientHeight: 1000 } }),
    ).toBe(0.4);
    expect(
      scrollDepth({
        documentElement: { scrollTop: 99_999, scrollHeight: 2000, clientHeight: 1000 },
      }),
    ).toBe(1);
  });

  it('falls back to body when there is no documentElement', () => {
    expect(scrollDepth({ body: { scrollTop: 1000, scrollHeight: 2000, clientHeight: 1000 } })).toBe(
      1,
    );
  });

  it('prefers scrollingElement and window scrollY fallback when documentElement.scrollTop is 0', () => {
    expect(
      scrollDepth({
        scrollingElement: { scrollTop: 900, scrollHeight: 2000, clientHeight: 1000 },
        documentElement: { scrollTop: 0, scrollHeight: 2000, clientHeight: 1000 },
      }),
    ).toBe(0.95);
  });
});

describe('generic-reading fixtures', () => {
  it('reads chapter from URL path', () => {
    const { doc } = loadFixture('webtoon-chapter.html');
    const state = readReadingState(doc, 'https://mangadex.org/chapter/178/', 1000, 0.9);
    expect(state).toMatchObject({
      connectorId: 'generic-reading',
      kind: 'novel',
      rawTitle: 'Tower of Sky',
      chapter: 178,
      progress: 0.9,
      paused: false,
      capturedAt: 1000,
    });
  });

  it('reads chapter from URL when title lacks chapter info', () => {
    const { doc } = loadFixture('paginated-reader.html');
    // URL has chapter that parses; og:title lacks chapter, so rawTitle is just "The Great Novel"
    const state = readReadingState(doc, 'https://reader.example.com/chapter/12.5', 2000, 0.95);
    expect(state).toMatchObject({
      connectorId: 'generic-reading',
      kind: 'novel',
      rawTitle: 'The Great Novel',
      chapter: 12.5,
      progress: 0.95,
      paused: false,
      capturedAt: 2000,
    });
  });

  it('reads og:title as rawTitle, chapter from URL', () => {
    const { doc } = loadFixture('text-novel.html');
    const state = readReadingState(
      doc,
      'https://novel.example.com/book/1/chapter-24.5-the-revelation',
      3000,
      0.8,
    );
    expect(state).toMatchObject({
      connectorId: 'generic-reading',
      kind: 'novel',
      rawTitle: 'The Quiet Kingdom - Chapter 89',
      chapter: 24.5,
      progress: 0.8,
      paused: false,
      capturedAt: 3000,
    });
  });

  it('returns null when no title can be found', () => {
    const doc: DocumentLike = {
      title: '',
      querySelector: () => null,
      querySelectorAll: () => [],
    };
    expect(readReadingState(doc, 'https://empty.example.com/', 0, 0.5)).toBeNull();
  });
});

describe('paged reader evidence', () => {
  const counterDoc = (html: string) => {
    const { document } = parseHTML(
      `<html><head><meta property="og:title" content="The Great Novel"></head><body>${html}</body></html>`,
    );
    return document as unknown as DocumentLike;
  };

  it.each([
    ['<span class="page-counter">Page 3 of 10</span>', 3, 10],
    ['<span class="page-counter">Pg. 2 / 12</span>', 2, 12],
    ['<span class="page-indicator">5 / 20</span>', 5, 20],
    ['<span class="pagination-status">p. 4 of 8</span>', 4, 8],
    ['<div data-page-current="10" data-page-total="10"></div>', 10, 10],
  ])('reads an explicit counter (%s) and derives progress from it', (html, page, pages) => {
    const state = readReadingState(
      counterDoc(html),
      'https://reader.example.com/chapter/12.5',
      2000,
      0.2,
    );
    expect(state).toMatchObject({ page, pages, progress: page / pages });
  });

  it.each([
    '<span class="page-counter">loading</span>',
    '<span class="page-counter">Page 0 of 10</span>',
    '<span class="page-counter">Page 12 of 10</span>',
    '<span class="page-counter">Page 2 of 2x</span>',
    '<div data-page-current="3" data-page-total=""></div>',
  ])('ignores a malformed counter (%s) and keeps scroll progress', (html) => {
    const state = readReadingState(
      counterDoc(html),
      'https://reader.example.com/chapter/12.5',
      2000,
      0.4,
    );
    expect(state).toMatchObject({ progress: 0.4 });
    expect(state?.page).toBeUndefined();
    expect(state?.pages).toBeUndefined();
  });

  it('keeps scroll progress and no page fields when the reader has no counter', () => {
    const state = readReadingState(
      counterDoc('<div id="chapter-content">Text</div>'),
      'https://reader.example.com/chapter/12.5',
      2000,
      0.7,
    );
    expect(state).toMatchObject({ progress: 0.7 });
    expect(state?.page).toBeUndefined();
    expect(state?.pages).toBeUndefined();
  });
});

describe('DEF-025 reading metadata boundary', () => {
  it.each([NaN, Infinity, -Infinity, -0.1, 1.1])(
    'rejects out-of-range reading progress %s',
    (progress) => {
      const { doc } = loadFixture('text-novel.html');
      expect(readReadingState(doc, 'https://reader.example/chapter/4', 1000, progress)).toBeNull();
    },
  );

  it('does not mistake a numeric book ID or an unnumbered special for a chapter', () => {
    const { doc } = loadFixture('paginated-reader.html');
    expect(
      readReadingState(doc, 'https://reader.example/book/999/chapter/special', 1000, 1)?.chapter,
    ).toBeUndefined();
  });

  it('does not infer a chapter number from an opaque document UUID', () => {
    const { doc } = loadFixture('paginated-reader.html');
    const result = readReadingState(
      doc,
      'https://reader.example/chapter/12345678-abcd-4321-abcd-123456789abc',
      1000,
      0.5,
    );
    expect(result).not.toBeNull();
    expect(result?.chapter).toBeUndefined();
  });
});

describe('generic reader evidence', () => {
  it('does not turn a listing or error page into a reading session', () => {
    const { doc } = loadFixture('text-novel.html');
    expect(hasReaderContent(doc, 'https://reader.example/books')).toBe(false);
    const { document } = parseHTML(
      '<html><head><title>Error</title></head><body>Not found</body></html>',
    );
    expect(
      hasReaderContent(document as unknown as DocumentLike, 'https://reader.example/chapter/1'),
    ).toBe(false);
  });

  it('recognizes explicit chapter content on a reader route', () => {
    const { doc } = loadFixture('text-novel.html');
    expect(hasReaderContent(doc, 'https://reader.example/chapter/89')).toBe(true);
    expect(hasReaderContent(doc, 'https://reader.example/chapter/89', true)).toBe(false);
  });
});

describe('reader viewport progress', () => {
  it('ignores a reader below the fold and a reader already above the viewport', () => {
    expect(readerViewportProgress({ top: 900, bottom: 1900, height: 1000 }, 800)).toEqual({
      visible: false,
      progress: 0,
    });
    expect(readerViewportProgress({ top: -1000, bottom: 0, height: 1000 }, 800)).toEqual({
      visible: false,
      progress: 0,
    });
  });

  it('measures actual reader geometry instead of surrounding page height', () => {
    expect(readerViewportProgress({ top: -100, bottom: 900, height: 1000 }, 400)).toEqual({
      visible: true,
      progress: 0.5,
    });
    expect(readerViewportProgress({ top: 0, bottom: 400, height: 400 }, 800)).toEqual({
      visible: true,
      progress: 1,
    });
  });

  it('does not credit a non-empty reader box that the browser says is not rendered', () => {
    const reportedVisible = vi.fn().mockReturnValue(false);
    let left = 0;
    const getComputedStyle = vi.fn(() => ({
      display: 'block',
      opacity: '1',
      visibility: 'visible',
      overflowY: 'visible',
    }));
    vi.stubGlobal('document', {
      querySelector: () => ({
        getBoundingClientRect: () => ({
          height: 200,
          width: 200,
          top: 0,
          bottom: 200,
          left,
          right: left + 200,
        }),
        checkVisibility: reportedVisible,
        closest: () => null,
      }),
    });
    vi.stubGlobal('window', { innerHeight: 400, innerWidth: 400, getComputedStyle });
    vi.stubGlobal('getComputedStyle', getComputedStyle);
    try {
      expect(currentReaderProgress()).toEqual({ visible: false, progress: 0 });
      expect(reportedVisible).toHaveBeenCalledWith({
        opacityProperty: true,
        visibilityProperty: true,
        contentVisibilityAuto: true,
      });
      reportedVisible.mockReturnValue(true);
      expect(currentReaderProgress()).toEqual({ visible: true, progress: 1 });
      left = 401;
      expect(currentReaderProgress()).toEqual({ visible: false, progress: 0 });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('uses the scrollable reader container rather than treating its viewport as complete', () => {
    expect(
      readerViewportProgress({ top: 0, bottom: 400, height: 400 }, 800, {
        scrollTop: 200,
        clientHeight: 400,
        scrollHeight: 1200,
      }),
    ).toEqual({ visible: true, progress: 0.5 });
  });
});
