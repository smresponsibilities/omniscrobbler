import { beforeEach, describe, expect, it, vi } from 'vitest';

const { store } = vi.hoisted(() => ({
  store: new Map<string, unknown>(),
}));

vi.mock('wxt/browser', async () => ({
  browser: {
    storage: (await import('../test/fake-storage')).fakeStorage(store),
  },
}));

import {
  CONNECTOR_FIXTURE_FORMAT,
  CONNECTOR_FIXTURE_VERSION,
  connectorFixture,
  explicitCustomEpisode,
  previewConnector,
} from './connector-wizard';
import {
  customRules,
  matchingCustomRule,
  validCustomRule,
  type CustomVideoRule,
} from './custom-video';
import { loadCustomRules, removeCustomRule, saveCustomRule } from './custom-video-store';
import { defaultRules, type CleanRule } from './resolver/clean';

const movieRule: CustomVideoRule = {
  origin: 'https://example.com',
  path: '/watch/*',
  titleSelector: 'h1',
  playerSelector: 'video',
};

const readerRule: CustomVideoRule = {
  ...movieRule,
  kind: 'manga',
  chapterSelector: '.chapter',
};

beforeEach(() => store.clear());

describe('connector path pattern', () => {
  it('matches one explicit trailing wildcard and refuses unrelated paths', () => {
    expect(matchingCustomRule('https://example.com/watch/12', [movieRule])).toEqual(movieRule);
    expect(matchingCustomRule('https://example.com/watch', [movieRule])).toEqual(movieRule);
    expect(matchingCustomRule('https://example.com/watchlist/12', [movieRule])).toBeUndefined();
    expect(matchingCustomRule('https://example.com/news', [movieRule])).toBeUndefined();
    expect(matchingCustomRule('https://other.example/watch/12', [movieRule])).toBeUndefined();
  });

  it('keeps a literal path prefix and rejects ambiguous star patterns', () => {
    const prefix = { ...movieRule, path: '/watch' };
    expect(matchingCustomRule('https://example.com/watch/12', [prefix])).toEqual(prefix);
    expect(matchingCustomRule('https://example.com/watcher/12', [prefix])).toBeUndefined();
    expect(validCustomRule({ ...movieRule, path: '/wa*tch' })).toBe(false);
    expect(validCustomRule({ ...movieRule, path: '/watch/*/*' })).toBe(false);
    expect(validCustomRule({ ...movieRule, path: '/watch/**' })).toBe(false);
    expect(validCustomRule({ ...movieRule, path: '/watch/*' })).toBe(true);
    expect(validCustomRule({ ...movieRule, path: '/watch/*', version: 3 })).toBe(true);
    expect(validCustomRule({ ...movieRule, version: 0 })).toBe(false);
    expect(validCustomRule({ ...movieRule, version: 1.5 })).toBe(false);
  });
});

describe('connector preview', () => {
  it('previews the cleaned title and chapter from live selector evidence', () => {
    expect(
      previewConnector(
        readerRule,
        {
          rawTitle: 'Watch Fixture Series [1080p]',
          chapterText: 'Chapter 12.5',
          url: 'https://example.com/watch/9?token=SECRET#private',
        },
        defaultRules,
      ),
    ).toEqual({
      rawTitle: 'Watch Fixture Series [1080p]',
      cleanedTitle: 'Fixture Series',
      chapter: 12.5,
    });
  });

  it('previews the cleaned title and explicit season and episode', () => {
    expect(
      previewConnector(
        movieRule,
        { rawTitle: 'Watch Fixture Series S02E03 [1080p]', url: 'https://example.com/watch/9' },
        defaultRules,
      ),
    ).toEqual({
      rawTitle: 'Watch Fixture Series S02E03 [1080p]',
      cleanedTitle: 'Fixture Series',
      season: 2,
      episode: 3,
    });
    expect(explicitCustomEpisode('Fixture Series Ep. 7')).toEqual({ episode: 7 });
    expect(explicitCustomEpisode('Fixture Series (episode-7)')).toEqual({ episode: 7 });
  });

  it('uses an explicit episode from the path and never a year or bare number', () => {
    expect(
      previewConnector(
        movieRule,
        { rawTitle: 'Fixture Series', url: 'https://example.com/episode-7?token=SECRET' },
        defaultRules,
      ),
    ).toEqual({ rawTitle: 'Fixture Series', cleanedTitle: 'Fixture Series', episode: 7 });
    expect(previewConnector(movieRule, { rawTitle: 'Fixture Series 2026' }, defaultRules)).toEqual({
      rawTitle: 'Fixture Series 2026',
      cleanedTitle: 'Fixture Series 2026',
    });
    expect(explicitCustomEpisode('Season 2026')).toBeUndefined();
    expect(explicitCustomEpisode('S01E0')).toBeUndefined();
  });

  it('applies the user cleanup chain exactly as the resolver will', () => {
    const custom: CleanRule = {
      name: 'fixture-prefix',
      pattern: /^Fixture\s+/i,
      replacement: '',
      enabled: true,
    };
    expect(
      previewConnector(
        movieRule,
        { rawTitle: 'Fixture Title', url: 'https://example.com/watch/1' },
        [custom],
      ),
    ).toEqual({ rawTitle: 'Fixture Title', cleanedTitle: 'Title' });
  });

  it('returns null when the rule, title or required chapter is unusable', () => {
    expect(previewConnector(readerRule, { rawTitle: '' }, defaultRules)).toBeNull();
    expect(
      previewConnector(
        readerRule,
        { rawTitle: 'Fixture Series', chapterText: 'Book 2026' },
        defaultRules,
      ),
    ).toBeNull();
    expect(previewConnector(readerRule, { rawTitle: 'Fixture Series' }, defaultRules)).toBeNull();
    expect(
      previewConnector({ ...movieRule, path: '/watch/**' }, { rawTitle: 'Fixture' }, defaultRules),
    ).toBeNull();
    const tooLong: CleanRule = {
      name: 'too-long',
      pattern: /^Fixture$/,
      replacement: 'x'.repeat(501),
      enabled: true,
    };
    expect(previewConnector(movieRule, { rawTitle: 'Fixture' }, [tooLong])).toBeNull();
  });
});

describe('safe connector fixture export', () => {
  it('exports the connector version, bounded titles and no page URL or HTML', () => {
    const saved = { ...readerRule, version: 3 };
    const preview = previewConnector(
      saved,
      {
        rawTitle: 'Watch Fixture Series [1080p]',
        chapterText: 'Chapter 12.5',
        url: 'https://example.com/watch/9?token=SECRET#private',
      },
      defaultRules,
    )!;
    const text = connectorFixture(saved, preview);
    expect(JSON.parse(text)).toEqual({
      format: CONNECTOR_FIXTURE_FORMAT,
      version: CONNECTOR_FIXTURE_VERSION,
      connector: {
        version: 3,
        origin: 'https://example.com',
        path: '/watch/*',
        kind: 'manga',
        titleSelector: 'h1',
        playerSelector: 'video',
        chapterSelector: '.chapter',
      },
      sample: {
        rawTitle: 'Watch Fixture Series [1080p]',
        cleanedTitle: 'Fixture Series',
        chapter: 12.5,
      },
    });
    expect(text).not.toContain('SECRET');
    expect(text).not.toContain('https://example.com/watch/9');
    expect(text).not.toContain('<');
  });

  it('refuses an invalid preview or a fixture with an unbounded title', () => {
    const preview = { rawTitle: 'Film', cleanedTitle: 'Film' };
    expect(() => connectorFixture({ ...movieRule, path: '/wa*tch' }, preview)).toThrow(/fixture/i);
    expect(() =>
      connectorFixture(movieRule, { rawTitle: 'Film', cleanedTitle: 'x'.repeat(501) }),
    ).toThrow(/fixture/i);
    expect(connectorFixture(movieRule, preview)).toContain('"version": 1');
  });
});

describe('versioned local connector', () => {
  it('increments the version for the same origin and starts new origins at one', async () => {
    const first = await saveCustomRule(movieRule);
    expect(first.version).toBe(1);
    const second = await saveCustomRule({ ...movieRule, titleSelector: 'h2' });
    expect(second.version).toBe(2);
    expect((await loadCustomRules()).find((rule) => rule.origin === movieRule.origin)).toEqual(
      second,
    );
    const other = await saveCustomRule({
      ...movieRule,
      origin: 'https://other.example',
      path: '/watch',
    });
    expect(other.version).toBe(1);
    expect(await loadCustomRules()).toHaveLength(2);
    await removeCustomRule(movieRule.origin);
    const restarted = await saveCustomRule(movieRule);
    expect(restarted.version).toBe(1);
  });

  it('rejects an invalid connector without touching stored versions', async () => {
    const saved = await saveCustomRule(movieRule);
    await expect(
      saveCustomRule({ ...movieRule, path: '/watch/**' }),
    ).rejects.toThrow(/connector/i);
    expect(await loadCustomRules()).toEqual([saved]);
    expect(() => customRules([{ ...movieRule, path: '/wa*tch' }])).toThrow();
  });
});
