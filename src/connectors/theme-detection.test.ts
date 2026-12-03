// CS-061: the CMS-template connectors (Madara, DooPlay, PsyPlay) ship no match patterns,
// because the sites running those themes change domain constantly. They are selected by the
// theme's own global object instead, so detection has to be precise: a page that merely has a
// title and paragraphs must still land on the generic reading connector.

import { describe, expect, it } from 'vitest';
import { dooplay, isDooPlayTheme } from './dooplay';
import { madara, isMadaraTheme } from './madara';
import { psyplay, isPsyPlayTheme } from './psyplay';
import { pickConnector, type DocumentLike } from './index';

/** An ordinary reader page: nothing about it belongs to a CMS theme. */
function plainReaderPage(): DocumentLike {
  return {
    title: 'Chapter 5 - Some Manga',
    querySelector: () => null,
    querySelectorAll: (selector: string) => (selector === 'p' ? Array.from({ length: 4 }) : []),
  };
}

const TEMPLATES = [
  { name: 'madara', detects: isMadaraTheme, globals: { wp_manga: {} } },
  { name: 'dooplay', detects: isDooPlayTheme, globals: { doo_media: { title: 'A Movie' } } },
  { name: 'psyplay', detects: isPsyPlayTheme, globals: { psy_media: { title: 'A Movie' } } },
];

describe('theme detection', () => {
  it.each(TEMPLATES)('$name recognises a page carrying its own global', ({ detects, globals }) => {
    expect(detects(globals)).toBe(true);
  });

  it.each(TEMPLATES)('$name ignores a page that does not carry it', ({ detects }) => {
    expect(detects({})).toBe(false);
    // An unrelated page still has these: only the theme's own names count.
    expect(detects({ window: {}, document: {}, jQuery: {} })).toBe(false);
  });

  it('keeps the three themes apart', () => {
    expect(isDooPlayTheme({ psy_media: {} })).toBe(false);
    expect(isPsyPlayTheme({ doo_media: {} })).toBe(false);
    expect(isMadaraTheme({ doo_player: {}, psy_player: {} })).toBe(false);
  });

  it('detects theme DOM markers in an MV3 isolated world where page globals are hidden', () => {
    const madaraDoc: DocumentLike = {
      title: 'Manga',
      querySelector: (s: string) =>
        s.includes('wp-manga') ? { getAttribute: () => null, textContent: '' } : null,
      querySelectorAll: () => [],
    };
    const dooDoc: DocumentLike = {
      title: 'Movie',
      querySelector: (s: string) =>
        s.includes('dooplay') ? { getAttribute: () => null, textContent: '' } : null,
      querySelectorAll: () => [],
    };
    const psyDoc: DocumentLike = {
      title: 'Movie',
      querySelector: (s: string) =>
        s.includes('psy-player') ? { getAttribute: () => null, textContent: '' } : null,
      querySelectorAll: () => [],
    };
    expect(isMadaraTheme({}, madaraDoc)).toBe(true);
    expect(isDooPlayTheme({}, dooDoc)).toBe(true);
    expect(isPsyPlayTheme({}, psyDoc)).toBe(true);
  });
});

describe('pickConnector and the template connectors', () => {
  const chapterUrl = 'https://mangahost.example/manga/some-series/chapter-5';

  it('picks the template connector when the theme announces itself', () => {
    const picked = pickConnector(chapterUrl, plainReaderPage(), undefined, { wp_manga: {} });
    expect(picked?.id).toBe('madara');
  });

  it('falls back to the generic reading connector on the same page without the theme', () => {
    const picked = pickConnector(chapterUrl, plainReaderPage(), undefined, {});
    expect(picked?.id).toBe('generic-reading');
  });

  it('reaches each template by its own global', () => {
    const movieUrl = 'https://streaming.example/watch/1';
    expect(pickConnector(movieUrl, plainReaderPage(), undefined, { doo_media: {} })?.id).toBe(
      'dooplay',
    );
    expect(pickConnector(movieUrl, plainReaderPage(), undefined, { psy_data: {} })?.id).toBe(
      'psyplay',
    );
  });

  it('still lets a named site connector win over a theme global', () => {
    const picked = pickConnector('https://www.netflix.com/watch/1', plainReaderPage(), undefined, {
      doo_media: {},
    });
    expect(picked?.id).toBe('netflix');
  });

  it('leaves a page that is neither a theme, a player, nor a reader alone', () => {
    const bare: DocumentLike = {
      title: 'Nothing in particular',
      querySelector: () => null,
      querySelectorAll: () => [],
    };
    expect(pickConnector('https://nothing-here.example/', bare, undefined, {})).toBeNull();
  });
});

describe('template connectors stay behind their theme', () => {
  it('declares each connector with no patterns, since a pattern list cannot track these hosts', () => {
    expect(madara.matches).toEqual([]);
    expect(dooplay.matches).toEqual([]);
    expect(psyplay.matches).toEqual([]);
  });
});
