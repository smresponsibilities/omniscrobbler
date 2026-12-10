// Fixture-based tests for the AO3 connector (CS-056): work title, author byline, chapter number
// from the chapter heading, and scroll depth as progress.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseHTML } from 'linkedom';
import { ao3, readAo3State } from './ao3';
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

const WORK_URL = 'https://archiveofourown.org/works/12345/chapters/67890';

describe('ao3 connector', () => {
  it('declares itself and claims the archive', () => {
    expect(ao3.id).toBe('ao3');
    expect(ao3.kind).toBe('novel');
    expect(ao3.matches).toContain('*://*.archiveofourown.org/*');
    expect(typeof ao3.read).toBe('function');
  });
});

describe('readAo3State fixture', () => {
  it('reads the work title, the author and the chapter number', () => {
    const state = readAo3State(loadFixture('ao3-work.html'), WORK_URL, 7000, 0.91);
    expect(state).toMatchObject({
      connectorId: 'ao3',
      kind: 'novel',
      url: WORK_URL,
      rawTitle: 'Salt and Ash',
      creator: 'Ada_Verne',
      chapter: 3,
      progress: 0.91,
      paused: false,
      capturedAt: 7000,
    });
  });

  it('never reports the URL chapter id as a chapter number', () => {
    const state = readAo3State(loadFixture('ao3-work.html'), WORK_URL, 0, 0.5);
    expect(state?.chapter).toBe(3);
    expect(state?.chapter).not.toBe(67890);
  });

  it('drops the trailing site suffix the page title carries', () => {
    const state = readAo3State(loadFixture('ao3-work.html'), WORK_URL, 0, 0.5);
    expect(state?.rawTitle).toBe('Salt and Ash');
  });

  it('omits the author rather than guessing when there is no byline', () => {
    const doc: DocumentLike = {
      title: 'Untitled Work',
      querySelector: (selector) =>
        selector === '#chapters .userstuff, #chapters.userstuff'
          ? { getAttribute: () => null }
          : null,
      querySelectorAll: () => [],
    };
    const state = readAo3State(doc, WORK_URL, 0, 0.4);
    expect(state?.rawTitle).toBe('Untitled Work');
    expect(state?.creator).toBeUndefined();
    expect(state?.chapter).toBeUndefined();
  });

  it('rejects listings and reader-shaped URLs without actual chapter content', () => {
    expect(
      readAo3State(loadFixture('ao3-work.html'), 'https://archiveofourown.org/works', 0, 1),
    ).toBeNull();
    const { document } = parseHTML('<title>Login | Archive of Our Own</title>');
    expect(readAo3State(document as unknown as DocumentLike, WORK_URL, 0, 1)).toBeNull();
  });

  it('returns null when the page has no title at all', () => {
    const empty: DocumentLike = {
      title: '',
      querySelector: () => null,
      querySelectorAll: () => [],
    };
    expect(readAo3State(empty, WORK_URL, 0, 1)).toBeNull();
  });
});
