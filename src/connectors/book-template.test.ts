// Fixture-based tests for the book template connector (CS-054). The fixtures pin the two
// metadata shapes a book site actually exposes: schema.org `Book` JSON-LD, and Open Graph with a
// plain author meta tag.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseHTML } from 'linkedom';
import { bookTemplate, isBookPage, readBookState } from './book-template';
import type { DocumentLike } from './generic-reading';

function loadFixture(name: string): DocumentLike {
  const html = readFileSync(join(process.cwd(), 'test/fixtures', name), 'utf8');
  const { document } = parseHTML(html);
  return {
    get title() {
      return document.querySelector('title')?.textContent ?? '';
    },
    querySelector: ((selectors: string) =>
      document.querySelector(selectors)) as DocumentLike['querySelector'],
    querySelectorAll: ((selectors: string) =>
      document.querySelectorAll(selectors)) as unknown as DocumentLike['querySelectorAll'],
  };
}

const GOODREADS_URL = 'https://www.goodreads.com/book/show/1.the-quiet-kingdom';
const STORYGRAPH_URL = 'https://app.thestorygraph.com/books/abc123';

describe('bookTemplate connector', () => {
  it('declares itself as a pattern-less template connector', () => {
    expect(bookTemplate.id).toBe('book-template');
    expect(bookTemplate.kind).toBe('novel');
    // Reached by the page's own book signal, not by a domain list (docs/CONNECTORS.md section 3).
    expect(bookTemplate.matches).toEqual([]);
    expect(typeof bookTemplate.read).toBe('function');
  });
});

describe('readBookState fixtures', () => {
  it('never records scrolling through a Goodreads or StoryGraph description as reading', () => {
    expect(readBookState(loadFixture('goodreads-book.html'), GOODREADS_URL, 1000, 1)).toBeNull();
    expect(readBookState(loadFixture('storygraph-book.html'), STORYGRAPH_URL, 1000, 1)).toBeNull();
  });

  function readerFixture(name: string): DocumentLike {
    const html = readFileSync(join(process.cwd(), 'test/fixtures', name), 'utf8');
    const { document } = parseHTML(html);
    const reader = document.createElement('div');
    reader.id = 'chapter-content';
    reader.textContent = 'Actual chapter text';
    document.body.appendChild(reader);
    return document as unknown as DocumentLike;
  }

  it('reads title, author and year when book metadata accompanies reader content', () => {
    const doc = readerFixture('goodreads-book.html');
    const state = readBookState(doc, GOODREADS_URL, 1000, 0.93);
    expect(state).toMatchObject({
      connectorId: 'book-template',
      kind: 'novel',
      url: GOODREADS_URL,
      rawTitle: 'The Quiet Kingdom',
      creator: 'Ada Verne',
      year: 2019,
      progress: 0.93,
      paused: false,
      capturedAt: 1000,
    });
  });

  it('reads an Open Graph book page with only a meta author', () => {
    const doc = readerFixture('storygraph-book.html');
    const state = readBookState(doc, STORYGRAPH_URL, 2000, 0.9);
    expect(state).toMatchObject({
      connectorId: 'book-template',
      kind: 'novel',
      rawTitle: 'Salt Harbour',
      creator: 'Priya Menon',
      progress: 0.9,
      capturedAt: 2000,
    });
    expect(state?.year).toBeUndefined();
    expect(state?.chapter).toBeUndefined();
  });

  it('keeps a chapter number when the reader URL carries one', () => {
    const doc = readerFixture('goodreads-book.html');
    const state = readBookState(doc, 'https://www.goodreads.com/book/show/1/chapter-7', 0, 0.95);
    expect(state?.chapter).toBe(7);
  });

  it('keeps page counter evidence and uses it for progress when present', () => {
    const doc = readerFixture('goodreads-book.html');
    const counter = (doc as unknown as Document).createElement('span');
    counter.className = 'page-counter';
    counter.textContent = 'Page 5 of 10';
    (doc as unknown as Document).body.appendChild(counter);
    const state = readBookState(doc, GOODREADS_URL, 1000, 0.2);
    expect(state).toMatchObject({ page: 5, pages: 10, progress: 0.5 });
  });

  it('keeps scroll progress and no page fields without a counter', () => {
    const doc = readerFixture('goodreads-book.html');
    const state = readBookState(doc, GOODREADS_URL, 1000, 0.6);
    expect(state).toMatchObject({ progress: 0.6 });
    expect(state?.page).toBeUndefined();
    expect(state?.pages).toBeUndefined();
  });

  it('returns null on a page that is not about a book', () => {
    const doc = loadFixture('webtoon-chapter.html');
    expect(readBookState(doc, 'https://mangadex.org/chapter/178/', 0, 0.5)).toBeNull();
  });
});

describe('isBookPage probe', () => {
  it('recognises both fixture shapes and nothing else', () => {
    expect(isBookPage(loadFixture('goodreads-book.html'))).toBe(true);
    expect(isBookPage(loadFixture('storygraph-book.html'))).toBe(true);
    expect(isBookPage(loadFixture('webtoon-chapter.html'))).toBe(false);
    expect(isBookPage(loadFixture('text-novel.html'))).toBe(false);
  });

  it('says no when the document cannot be queried at all', () => {
    const empty: DocumentLike = {
      title: '',
      querySelector: () => null,
      querySelectorAll: () => [],
    };
    expect(isBookPage(empty)).toBe(false);
  });
});
