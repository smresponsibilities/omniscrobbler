// Fixture-based tests for the site connectors, per CS-029's acceptance list.
// Each connector overrides only the fields the generic reading connector gets
// wrong: connectorId and kind.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseHTML } from 'linkedom';
import { pickConnector, connectors } from './index';
import { readMangaDexState } from './mangadex';
import { readWebtoonsState } from './webtoons';
import { readBatotoState } from './batoto';
import { readAsuraScansState } from './asurascans';
import { readToonilyState } from './toonily';
import { asurascans } from './asurascans';
import { toonily } from './toonily';

function loadFixture(name: string) {
  const html = readFileSync(join(process.cwd(), 'test/fixtures', name), 'utf8');
  const { document } = parseHTML(html);
  const doc = {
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

describe('site connector pickConnector', () => {
  it('matches mangadex URLs', () => {
    const picked = pickConnector(
      'https://mangadex.org/chapter/12.5/',
      loadFixture('mangadex-chapter.html').doc,
      connectors,
    );
    expect(picked?.id).toBe('mangadex');
  });

  it('matches webtoons URLs', () => {
    const picked = pickConnector(
      'https://webtoons.com/en/title/tower-of-sky/episode-12',
      loadFixture('webtoons-chapter.html').doc,
      connectors,
    );
    expect(picked?.id).toBe('webtoons');
  });

  it('matches batoto URLs', () => {
    const picked = pickConnector(
      'https://bato.to/chapter/12',
      loadFixture('batoto-chapter.html').doc,
      connectors,
    );
    expect(picked?.id).toBe('batoto');
  });

  it('matches asurascans URLs', () => {
    const picked = pickConnector(
      'https://asurascans.com/chapter/15/',
      loadFixture('asurascans-chapter.html').doc,
      connectors,
    );
    expect(picked?.id).toBe('asurascans');
  });

  it('matches toonily URLs', () => {
    const picked = pickConnector(
      'https://toonily.com/tower-of-sky/chapter-15',
      loadFixture('toonily-chapter.html').doc,
      connectors,
    );
    expect(picked?.id).toBe('toonily');
  });

  it('reads chapter from URL and overrides kind to manga', () => {
    const { doc } = loadFixture('asurascans-chapter.html');
    const state = readAsuraScansState(doc, 'https://asurascans.com/chapter/15/', 1000);
    expect(state).toMatchObject({
      connectorId: 'asurascans',
      kind: 'manga',
      rawTitle: 'Tower of Sky - Chapter 15',
      chapter: 15,
      paused: false,
    });
  });

  it('reads chapter from URL and overrides kind to manga', () => {
    const { doc } = loadFixture('toonily-chapter.html');
    const state = readToonilyState(doc, 'https://toonily.com/tower-of-sky/chapter-15', 1000);
    expect(state).toMatchObject({
      connectorId: 'toonily',
      kind: 'manga',
      rawTitle: 'Tower of Sky - Chapter 15',
      chapter: 15,
      paused: false,
    });
  });
});

describe('mangadex connector', () => {
  it('reads chapter from URL and overrides kind to manga', () => {
    const { doc } = loadFixture('mangadex-chapter.html');
    const state = readMangaDexState(doc, 'https://mangadex.org/chapter/12.5/', 1000);
    expect(state).toMatchObject({
      connectorId: 'mangadex',
      kind: 'manga',
      rawTitle: 'Tower of Sky - Chapter 12.5',
      chapter: 12.5,
      paused: false,
    });
  });

  it('captures chapterId from URL to skip resolution', () => {
    const { doc } = loadFixture('mangadex-chapter.html');
    const state = readMangaDexState(doc, 'https://mangadex.org/chapter/12.5/', 1000);
    expect((state as Record<string, unknown>).chapterId).toBe(12.5);
  });
});

describe('webtoons connector', () => {
  it('reads chapter from URL and overrides kind to manga', () => {
    const { doc } = loadFixture('webtoons-chapter.html');
    const state = readWebtoonsState(
      doc,
      'https://webtoons.com/en/title/tower-of-sky/episode-12',
      1000,
    );
    expect(state).toMatchObject({
      connectorId: 'webtoons',
      kind: 'manga',
      rawTitle: 'Tower of Sky - Chapter 12',
      chapter: 12,
      paused: false,
    });
  });
});

describe('batoto connector', () => {
  it('reads chapter from URL and overrides kind to manga', () => {
    const { doc } = loadFixture('batoto-chapter.html');
    const state = readBatotoState(doc, 'https://bato.to/chapter/12', 1000);
    expect(state).toMatchObject({
      connectorId: 'batoto',
      kind: 'manga',
      rawTitle: 'Tower of Sky - Chapter 12',
      chapter: 12,
      paused: false,
    });
  });
});
