// Fixture-based tests for the site connectors, per CS-029's acceptance list.
// Each connector overrides only the fields the generic reading connector gets
// wrong: connectorId and kind.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseHTML } from 'linkedom';
import { pickConnector, connectors } from './index';
import { readMangaDexState } from './mangadex';
import { readWebtoonsState, webtoons } from './webtoons';
import { readBatotoState } from './batoto';
import { readAsuraScansState } from './asurascans';
import { readToonilyState } from './toonily';
import type { DocumentLike } from './generic-reading';
import type { MediaState } from '../types';

/**
 * Every field `MediaState` declares (`src/types.ts`). A connector may attach nothing else to what
 * it returns: an undeclared property only survives through a cast, reaches the tracker as an
 * untyped extra, and has no reader to justify it.
 */
const MEDIA_STATE_KEYS = [
  'connectorId',
  'kind',
  'url',
  'rawTitle',
  'season',
  'episode',
  'chapter',
  'volume',
  'mangaSeriesId',
  'page',
  'pages',
  'year',
  'position',
  'duration',
  'progress',
  'paused',
  'capturedAt',
] as const satisfies readonly (keyof MediaState)[];

/** The properties a state carries that `MediaState` does not declare. Empty, or it is a cast. */
function undeclaredKeys(state: MediaState | null): string[] {
  const declared = new Set<string>(MEDIA_STATE_KEYS);
  return Object.keys(state ?? {}).filter((key) => !declared.has(key));
}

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
      'https://mangadex.org/chapter/12345678-1234-1234-1234-123456789abc/',
      loadFixture('mangadex-chapter.html').doc,
      connectors,
    );
    expect(picked?.id).toBe('mangadex');
  });

  it('matches webtoons URLs', () => {
    const picked = pickConnector(
      'https://www.webtoons.com/en/action/the-god-of-high-school/ep-1/viewer?title_no=66&episode_no=1',
      loadFixture('webtoons-chapter.html').doc,
      connectors,
    );
    expect(picked?.id).toBe('webtoons');
  });

  it('matches webtoons on the mobile subdomain and the bare host', () => {
    const doc = loadFixture('webtoons-chapter.html').doc;
    expect(
      pickConnector(
        'https://m.webtoons.com/en/action/god/ep-2/viewer?title_no=1&episode_no=2',
        doc,
        connectors,
      )?.id,
    ).toBe('webtoons');
    expect(
      pickConnector('https://webtoons.com/en/title/tower-of-sky/episode-12', doc, connectors)?.id,
    ).toBe('webtoons');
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
  const chapterUrl = 'https://mangadex.org/chapter/12345678-1234-1234-1234-123456789abc/1';

  it('claims series pages but never records them as chapters', () => {
    const { doc } = loadFixture('mangadex-chapter.html');
    const url = 'https://mangadex.org/title/7f9915f2-3c98-4eb6-ac6f-f0bb489c8cb7/series';
    expect(pickConnector(url, doc, connectors)?.id).toBe('mangadex');
    expect(readMangaDexState(doc, url, 1000, 1)).toBeNull();
  });

  it.each([
    'https://mangadex.org/chapter/12.5/',
    'https://mangadex.org/chapter/------------------------------------',
    'https://mangadex.org.invalid/chapter/12345678-1234-1234-1234-123456789abc',
    'https://user:pass@mangadex.org/chapter/12345678-1234-1234-1234-123456789abc',
    'ftp://mangadex.org/chapter/12345678-1234-1234-1234-123456789abc',
  ])('does not capture valid-looking reader DOM at an invalid release URL (%s)', (url) => {
    const { doc } = loadFixture('mangadex-chapter.html');
    expect(readMangaDexState(doc, url, 1000, 1)).toBeNull();
  });

  it('ignores a site-name-only loading shell', () => {
    const { document } = parseHTML(
      '<html><head><title>MangaDex</title><meta property="og:title" content="MangaDex"></head><body></body></html>',
    );
    expect(readMangaDexState(document as unknown as DocumentLike, chapterUrl, 1000, 1)).toBeNull();
  });

  it('prefers reader metadata over stale site-name metadata', () => {
    const { document } = parseHTML(
      '<html><head><title>MangaDex</title><meta property="og:title" content="MangaDex"></head><body><div class="md--reader-header"><a class="reader--header-manga">Tower of Sky</a><div class="reader--meta chapter">Ch. 12.5</div></div><div class="md--reader-pages"><div class="md--page"><img src="page.png"></div></div></body></html>',
    );
    expect(
      readMangaDexState(document as unknown as DocumentLike, chapterUrl, 1000, 0.9),
    ).toMatchObject({ rawTitle: 'Tower of Sky - Chapter 12.5', chapter: 12.5, progress: 0.9 });
  });

  it.each([
    ['Oneshot', 'Haru no Umebi - Oneshot', undefined],
    ['Special', 'Haru no Umebi - Special', undefined],
    ['Ch. 0', 'Haru no Umebi - Chapter 0', 0],
    ['Ch. 12.5', 'Haru no Umebi - Chapter 12.5', 12.5],
    ['Ch. 12.5a', 'Haru no Umebi - Ch. 12.5a', undefined],
    ['Ch. 12.5.2', 'Haru no Umebi - Ch. 12.5.2', undefined],
    ['Ch. 12-13', 'Haru no Umebi - Ch. 12-13', undefined],
    ['Ch. 12.5 / 13', 'Haru no Umebi - Ch. 12.5 / 13', undefined],
    ['Vol. 4, Ch. 35', 'Haru no Umebi - Chapter 35', 35],
  ] as const)(
    'reads a real reader with %s and stable page-independent identity',
    (position, title, chapter) => {
      const { document } = parseHTML(
        `<html><head><title>1 | ${position} - Haru no Umebi - MangaDex</title></head><body><div class="md--reader-header"><a class="reader--header-manga">Haru no Umebi</a><div class="reader--meta chapter">${position}</div><div class="reader--meta page">Pg. 1 / 79</div></div><div class="md--reader-pages"><div class="md--page"><img src="blob:https://mangadex.org/page"></div></div></body></html>`,
      );
      const state = readMangaDexState(document as unknown as DocumentLike, chapterUrl, 1000, 1);
      expect(state?.rawTitle).toBe(title);
      expect(state?.chapter).toBe(chapter);
      expect(state?.progress).toBe(1 / 79);
      document.title = `79 | ${position} - Haru no Umebi - MangaDex`;
      document.querySelector('.reader--meta.page')!.textContent = 'Pg. 79 / 79';
      const end = readMangaDexState(document as unknown as DocumentLike, chapterUrl, 2000, 0);
      expect(end?.rawTitle).toBe(title);
      expect(end?.progress).toBe(1);
    },
  );

  it('keeps explicit page evidence from the reader counter', () => {
    const { document } = parseHTML(
      '<div class="md--reader-header"><a class="reader--header-manga">Example</a><div class="reader--meta chapter">Ch. 2</div><div class="reader--meta page">Pg. 10 / 10</div></div><div class="md--reader-pages"><div class="md--page"><img src="page.png"></div></div>',
    );
    expect(
      readMangaDexState(document as unknown as DocumentLike, chapterUrl, 1000, 0),
    ).toMatchObject({ page: 10, pages: 10, progress: 1 });
  });

  it('uses hydrated reader metadata even before the document title exists', () => {
    const { document } = parseHTML(
      '<html><head></head><body><div class="md--reader-header"><a class="reader--header-manga">Haru no Umebi</a><div class="reader--meta chapter">Oneshot</div><div class="reader--meta page">Pg. 1 / 79</div></div><div class="md--reader-pages"><div class="md--page"><img src="page.png"></div></div></body></html>',
    );
    const doc = document as unknown as DocumentLike;
    expect(readMangaDexState(doc, chapterUrl, 1000, 0)).toMatchObject({
      rawTitle: 'Haru no Umebi - Oneshot',
      progress: 1 / 79,
    });
    document.querySelector('img')!.setAttribute('src', '');
    expect(readMangaDexState(doc, chapterUrl, 1000, 0)).toBeNull();
    document.querySelector('img')!.setAttribute('src', 'page.png');
    document.querySelector('.reader--meta.page')!.textContent = 'Pg. loading';
    expect(readMangaDexState(doc, chapterUrl, 1000, 1)).toBeNull();
    document.querySelector('.reader--meta.page')!.textContent = 'Pg. 1 / 999999999999999999999';
    expect(readMangaDexState(doc, chapterUrl, 1000, 0)).toBeNull();
  });

  it.each([
    'Pg. 1 / 2.5',
    'Pg. 1 / 2x',
    'Pg. 1 / 2 / 3',
    'loading Pg. 1 / 2',
    'Pg. 1 / 2 pending',
    'Pg. 0 / 2',
    'Pg. 3 / 2',
  ])('rejects a malformed or impossible counter (%s)', (counter) => {
    const { document } = parseHTML(
      '<div class="md--reader-header"><a class="reader--header-manga">Example</a><div class="reader--meta chapter">Ch. 1</div><div class="reader--meta page"></div></div><div class="md--reader-pages"><div class="md--page"><img src="page.png"></div></div>',
    );
    document.querySelector('.reader--meta.page')!.textContent = counter;
    expect(readMangaDexState(document as unknown as DocumentLike, chapterUrl, 1000, 1)).toBeNull();
  });

  it('extracts only a valid same-origin series UUID and explicit volume from reader metadata', () => {
    const id = '7f9915f2-3c98-4eb6-ac6f-f0bb489c8cb7';
    const { document } = parseHTML(
      `<div class="md--reader-header"><a class="reader--header-manga" href="/title/${id}/series">Example</a><div class="reader--meta chapter">Vol. 4, Ch. 12.5</div></div><div class="md--reader-pages"><div class="md--page"><img src="page.png"></div></div>`,
    );
    const doc = document as unknown as DocumentLike;
    expect(readMangaDexState(doc, chapterUrl, 1000, 1)).toMatchObject({
      mangaSeriesId: id,
      volume: 4,
      chapter: 12.5,
    });
    document.querySelector('a')!.setAttribute('href', 'https://example.invalid/title/' + id);
    expect(readMangaDexState(doc, chapterUrl, 1000, 1)?.mangaSeriesId).toBeUndefined();
  });

  it('rejects chapter-looking titles without reader images', () => {
    const { document } = parseHTML('<title>Chapter 35 - MangaDex</title><h1>Loading</h1>');
    expect(readMangaDexState(document as unknown as DocumentLike, chapterUrl, 1000, 1)).toBeNull();
  });

  it('reads chapter from reader metadata and overrides kind to manga', () => {
    const { doc } = loadFixture('mangadex-chapter.html');
    const state = readMangaDexState(
      doc,
      'https://mangadex.org/chapter/12345678-1234-1234-1234-123456789abc/',
      1000,
    );
    expect(state).toMatchObject({
      connectorId: 'mangadex',
      kind: 'manga',
      rawTitle: 'Tower of Sky - Chapter 12.5',
      chapter: 12.5,
      paused: false,
    });
  });

  describe('reading connectors attach nothing beyond MediaState', () => {
    it('mangadex adds no undeclared properties', () => {
      const { doc } = loadFixture('mangadex-chapter.html');
      const state = readMangaDexState(
        doc,
        'https://mangadex.org/chapter/12345678-1234-1234-1234-123456789abc/',
        1000,
      );
      expect(undeclaredKeys(state)).toEqual([]);
    });

    it('asurascans adds no undeclared properties', () => {
      const { doc } = loadFixture('asurascans-chapter.html');
      const state = readAsuraScansState(doc, 'https://asurascans.com/chapter/15/', 1000);
      expect(undeclaredKeys(state)).toEqual([]);
    });

    it('toonily adds no undeclared properties', () => {
      const { doc } = loadFixture('toonily-chapter.html');
      const state = readToonilyState(doc, 'https://toonily.com/tower-of-sky/chapter-15', 1000);
      expect(undeclaredKeys(state)).toEqual([]);
    });
  });
});

describe('webtoons connector', () => {
  it.each([
    'https://www.webtoons.com/en/fantasy/tower-of-sky/list?title_no=1',
    'https://www.webtoons.com/en/fantasy/tower-of-sky/ep-12/viewer?title_no=1&episode_no=12',
    'https://www.webtoons.com/en/romance/lore-olympus/episode-1/prologue/viewer?title_no=1720&episode_no=1',
  ])('rejects non-reader and error pages at %s', (url) => {
    const { document } = parseHTML(
      '<html><head><title>WEBTOON</title></head><body><h1>404</h1></body></html>',
    );
    expect(readWebtoonsState(document as unknown as DocumentLike, url, 1000, 1)).toBeNull();
  });

  it.each(['src=""', 'data-url=""', 'src=" " data-url=" "'])(
    'rejects an empty Webtoons panel (%s)',
    (attributes) => {
      const { document } = parseHTML(
        `<title>Episode 3</title><div id="_imageList"><img ${attributes}></div>`,
      );
      expect(
        readWebtoonsState(
          document as unknown as DocumentLike,
          'https://www.webtoons.com/en/fantasy/series/ep-3/viewer',
          1000,
          1,
        ),
      ).toBeNull();
    },
  );

  it('rejects an episode listing even if it has images', () => {
    const { doc } = loadFixture('webtoons-chapter.html');
    expect(
      readWebtoonsState(doc, 'https://www.webtoons.com/en/fantasy/series/list', 1000, 1),
    ).toBeNull();
  });

  it('uses the episode number rather than digits in the series slug', () => {
    const { doc } = loadFixture('webtoons-chapter.html');
    expect(
      readWebtoonsState(doc, 'https://www.webtoons.com/en/fantasy/2024/ep-12/viewer', 1000),
    ).toMatchObject({ chapter: 12 });
  });

  it.each([
    'title_no=1&episode_no=2&episode_no=3',
    'title_no=1&title_no=1&episode_no=2',
    'title_no=0&episode_no=2',
    'title_no=1&episode_no=0',
    'title_no=1&episode_no=',
    'title_no=1&episode_no=2.5',
    'title_no=1&episode_no=2e1',
    'title_no=1&episode_no=100000000000000000000',
  ])('rejects ambiguous or invalid explicit IDs (%s)', (query) => {
    const { doc } = loadFixture('webtoons-chapter.html');
    const url = 'https://www.webtoons.com/en/fantasy/series/ep-2/viewer?' + query;
    expect(readWebtoonsState(doc, url, 1000, 1)).toBeNull();
  });

  it.each([
    'https://webtoons.com.invalid/viewer',
    'https://unrelated.webtoons.com/viewer',
    'ftp://www.webtoons.com/viewer',
    'https://user:pass@www.webtoons.com/viewer',
  ])('rejects reader DOM at an unsupported origin (%s)', (url) => {
    const { doc } = loadFixture('webtoons-chapter.html');
    expect(readWebtoonsState(doc, url + '?title_no=1&episode_no=2', 1000, 1)).toBeNull();
  });

  it.each([
    'special/viewer',
    'ep-0/viewer',
    'ep-9007199254740992/viewer',
    'special/viewer?episode_no=9007199254740992',
    'special/viewer?episode_no=99999999999999999999',
  ])('rejects an absent or unsafe episode number (%s)', (suffix) => {
    const { doc } = loadFixture('webtoons-chapter.html');
    const url = 'https://www.webtoons.com/en/fantasy/series/' + suffix;
    expect(readWebtoonsState(doc, url, 1000, 1)).toBeNull();
  });

  it('accepts unambiguous leading-zero ID aliases', () => {
    const { doc } = loadFixture('webtoons-chapter.html');
    const url =
      'https://www.webtoons.com/en/fantasy/series/ep-2/viewer?title_no=001&episode_no=002';
    expect(readWebtoonsState(doc, url, 1000, 0.5)).toMatchObject({ chapter: 2, progress: 0.5 });
  });

  it('declares the real viewer patterns, including www and m subdomains', () => {
    expect(webtoons.matches).toContain('*://*.webtoons.com/*');
  });

  it('reads chapter from URL and overrides kind to manga', () => {
    const { doc } = loadFixture('webtoons-chapter.html');
    const state = readWebtoonsState(
      doc,
      'https://www.webtoons.com/en/fantasy/tower-of-sky/ep-12/viewer?title_no=1&episode_no=12',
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

  it('passes the measured scroll depth through as progress', () => {
    const { doc } = loadFixture('webtoons-chapter.html');
    const state = readWebtoonsState(
      doc,
      'https://www.webtoons.com/en/fantasy/tower-of-sky/ep-1/viewer',
      1000,
      0.9,
    );
    expect(state?.progress).toBe(0.9);
  });
  it('passes measured scroll depth through for all manga reading connectors', () => {
    const md = readMangaDexState(
      loadFixture('mangadex-chapter.html').doc,
      'https://mangadex.org/chapter/12345678-1234-1234-1234-123456789abc/',
      1000,
      0.92,
    );
    const bt = readBatotoState(
      loadFixture('batoto-chapter.html').doc,
      'https://bato.to/chapter/12',
      1000,
      0.93,
    );
    const as = readAsuraScansState(
      loadFixture('asurascans-chapter.html').doc,
      'https://asurascans.com/chapter/15/',
      1000,
      0.94,
    );
    const tn = readToonilyState(
      loadFixture('toonily-chapter.html').doc,
      'https://toonily.com/tower-of-sky/chapter-15',
      1000,
      0.95,
    );
    expect(md?.progress).toBe(0.92);
    expect(bt?.progress).toBe(0.93);
    expect(as?.progress).toBe(0.94);
    expect(tn?.progress).toBe(0.95);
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

describe('reader route and content guard', () => {
  it.each([
    [readBatotoState, 'https://bato.to/chapter/12'],
    [readAsuraScansState, 'https://asurascans.com/chapter/15'],
    [readToonilyState, 'https://toonily.com/tower-of-sky/chapter-15'],
  ] as const)('rejects reader-shaped error routes without reader panels', (read, url) => {
    const { document } = parseHTML(
      '<html><head><title>Chapter not found</title></head><body><p>Error</p></body></html>',
    );
    expect(read(document as unknown as DocumentLike, url, 1000, 1)).toBeNull();
  });
});
