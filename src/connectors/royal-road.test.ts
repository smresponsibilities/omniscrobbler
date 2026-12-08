// Fixture-based tests for the Royal Road connector (CS-055): the chapter number comes from the
// page heading, never from the URL's chapter id, and progress is scroll depth.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseHTML } from 'linkedom';
import { royalRoad, readRoyalRoadState } from './royal-road';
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

/** Royal Road's chapter URLs end in a chapter *id*, which must never be reported as a number. */
const CHAPTER_URL = 'https://www.royalroad.com/fiction/12345/delve/chapter/1399402/the-deep';

describe('royalRoad connector', () => {
  it('declares itself and claims its domains', () => {
    expect(royalRoad.id).toBe('royal-road');
    expect(royalRoad.kind).toBe('novel');
    expect(royalRoad.matches).toContain('*://*.royalroad.com/*');
    expect(typeof royalRoad.read).toBe('function');
  });
});

describe('readRoyalRoadState fixture', () => {
  it('reads the title, the real chapter number and scroll depth', () => {
    const state = readRoyalRoadState(
      loadFixture('royalroad-chapter.html'),
      CHAPTER_URL,
      5000,
      0.95,
    );
    expect(state).toMatchObject({
      connectorId: 'royal-road',
      kind: 'novel',
      url: CHAPTER_URL,
      rawTitle: 'Chapter 42: The Deep - Delve',
      chapter: 42,
      progress: 0.95,
      paused: false,
      capturedAt: 5000,
    });
  });

  it('never reports the URL chapter id as a chapter number', () => {
    const state = readRoyalRoadState(loadFixture('royalroad-chapter.html'), CHAPTER_URL, 0, 0.5);
    expect(state?.chapter).toBe(42);
    expect(state?.chapter).not.toBe(1399402);
  });

  it('reads the chapter number out of the fiction title when the heading lacks one', () => {
    const { document } = parseHTML(
      '<html><head><title>The Quiet Kingdom - Chapter 89</title></head><body><h1>The Quiet Kingdom</h1><div class="chapter-content">Text</div></body></html>',
    );
    const doc = document as unknown as DocumentLike;
    const state = readRoyalRoadState(
      doc,
      'https://www.royalroad.com/fiction/1/x/chapter/9/y',
      0,
      1,
    );
    expect(state?.chapter).toBe(89);
  });

  it('rejects a fiction overview and an error shell on a chapter URL', () => {
    expect(
      readRoyalRoadState(
        loadFixture('royalroad-chapter.html'),
        'https://www.royalroad.com/fiction/12345/delve',
        0,
        1,
      ),
    ).toBeNull();
    const { document } = parseHTML('<title>Chapter not found</title>');
    expect(readRoyalRoadState(document as unknown as DocumentLike, CHAPTER_URL, 0, 1)).toBeNull();
  });

  it('returns null when the page has no title to report', () => {
    const empty: DocumentLike = {
      title: '',
      querySelector: () => null,
      querySelectorAll: () => [],
    };
    expect(readRoyalRoadState(empty, CHAPTER_URL, 0, 1)).toBeNull();
  });
});
