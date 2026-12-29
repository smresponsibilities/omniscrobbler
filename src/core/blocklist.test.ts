import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MediaState } from '../types';

const { store } = vi.hoisted(() => ({ store: new Map<string, unknown>() }));

vi.mock('wxt/browser', async () => ({
  browser: {
    storage: (await import('../test/fake-storage')).fakeStorage(store),
  },
}));

import {
  EMPTY_BLOCKLIST,
  blocklist,
  blockTitle,
  formatList,
  isBlocked,
  parseList,
  saveBlocklist,
  siteBlocked,
  titleBlocked,
} from './blocklist';

function state(overrides: Partial<MediaState> = {}): MediaState {
  return {
    connectorId: 'generic-video',
    kind: 'movie',
    url: 'https://www.example.com/watch/1',
    rawTitle: 'A Movie',
    progress: 0.5,
    paused: false,
    capturedAt: 1,
    ...overrides,
  };
}

const LIST = { titles: ['Trailer', 'the office'], sites: ['*://*.youtube.com/*', 'twitch.tv'] };

beforeEach(() => store.clear());

describe('titleBlocked', () => {
  it('matches a substring case-insensitively', () => {
    expect(titleBlocked('Official Trailer', LIST)).toBe(true);
    expect(titleBlocked('THE OFFICE - S01E01', LIST)).toBe(true);
    expect(titleBlocked('A Quiet Movie', LIST)).toBe(false);
  });

  it('blocks nothing when the list is empty', () => {
    expect(titleBlocked('Anything', EMPTY_BLOCKLIST)).toBe(false);
  });
});

describe('siteBlocked', () => {
  it('matches a match-pattern entry by its host', () => {
    expect(siteBlocked('https://m.youtube.com/watch?v=1', LIST)).toBe(true);
    expect(siteBlocked('https://youtube.com/watch?v=1', LIST)).toBe(true);
  });

  it('matches a bare hostname including its subdomains', () => {
    expect(siteBlocked('https://twitch.tv/x', LIST)).toBe(true);
    expect(siteBlocked('https://www.twitch.tv/x', LIST)).toBe(true);
  });

  it('never matches an unrelated host that merely ends with the same letters', () => {
    expect(siteBlocked('https://nottwitch.tv/x', LIST)).toBe(false);
    expect(siteBlocked('https://youtube.com.evil.net/x', LIST)).toBe(false);
  });

  it('returns false for an unparseable url instead of throwing', () => {
    expect(siteBlocked('not a url', LIST)).toBe(false);
  });
});

describe('isBlocked', () => {
  it('blocks on either list', () => {
    expect(isBlocked(state({ rawTitle: 'Trailer' }), LIST)).toBe(true);
    expect(isBlocked(state({ url: 'https://www.twitch.tv/streamer' }), LIST)).toBe(true);
    expect(isBlocked(state(), LIST)).toBe(false);
  });
});

describe('blocklist', () => {
  it('reads the stored lists', async () => {
    store.set('settings', { blocklist: { titles: ['Trailer'], sites: ['twitch.tv'] } });
    expect(await blocklist()).toEqual({ titles: ['Trailer'], sites: ['twitch.tv'] });
  });

  it('is empty when nothing is configured, or when the config is malformed', async () => {
    expect(await blocklist()).toEqual(EMPTY_BLOCKLIST);
    store.set('settings', { blocklist: { titles: 'Trailer', sites: [1, '  '] } });
    expect(await blocklist()).toEqual({ titles: [], sites: [] });
  });
});

describe('parseList / formatList', () => {
  it('round-trips a text area without blank lines', () => {
    expect(parseList('Trailer\n\n  the office \n')).toEqual(['Trailer', 'the office']);
    expect(formatList(['Trailer', 'the office'])).toBe('Trailer\nthe office');
    expect(parseList(formatList([]))).toEqual([]);
  });
});

describe('DEF-017 path and port qualified blocklist', () => {
  it('blocks shorts without blocking ordinary videos', () => {
    const list = { titles: [], sites: ['https://www.youtube.com/shorts/*'] };
    expect(siteBlocked('https://www.youtube.com/shorts/abc', list)).toBe(true);
    expect(siteBlocked('https://www.youtube.com/watch?v=abc', list)).toBe(false);
    expect(siteBlocked('http://www.youtube.com/shorts/abc', list)).toBe(false);
  });

  it('distinguishes explicit ports', () => {
    const list = { titles: [], sites: ['http://localhost:5173/private/*'] };
    expect(siteBlocked('http://localhost:5173/private/a', list)).toBe(true);
    expect(siteBlocked('http://localhost:5174/private/a', list)).toBe(false);
    expect(siteBlocked('http://localhost:5173/public/a', list)).toBe(false);
  });
});

it('adds a quick title block without losing settings or duplicating entries', async () => {
  store.set('settings', {
    blocklist: { titles: ['Trailer'], sites: ['example.com'] },
    theme: 'dark',
  });
  await blockTitle(' A Movie ');
  await blockTitle('a movie');
  expect(await blocklist()).toEqual({ titles: ['Trailer', 'A Movie'], sites: ['example.com'] });
  expect(store.get('settings')).toMatchObject({ theme: 'dark' });
});

it('does not mutate the default empty blocklist when adding a first title', async () => {
  await blockTitle('First title');
  expect(EMPTY_BLOCKLIST.titles).toEqual([]);
  expect(await blocklist()).toEqual({ titles: ['First title'], sites: [] });
});

it('preserves separately changed title and site lists and unrelated settings', async () => {
  const original = { titles: [], sites: ['example.com'] };
  store.set('settings', { blocklist: original, unrelated: true });
  const siteEdit = { ...original, sites: ['example.com', 'private.invalid'] };
  const titleEdit = { ...original, titles: ['Trailer'] };
  await Promise.all([saveBlocklist(original, siteEdit), saveBlocklist(original, titleEdit)]);
  expect(await blocklist()).toEqual({ titles: ['Trailer'], sites: siteEdit.sites });
  expect(store.get('settings')).toMatchObject({ unrelated: true });
});

it('rejects the whole edit when a newer quick-block changed the edited list', async () => {
  const original = { titles: ['Trailer'], sites: [] };
  store.set('settings', { blocklist: original });
  await blockTitle('Private Screening');
  const latest = await blocklist();
  expect(await saveBlocklist(original, { titles: [], sites: ['new.invalid'] })).toEqual({
    saved: false,
  });
  expect(await blocklist()).toEqual(latest);
  expect(await saveBlocklist(latest, { ...latest, titles: ['Trailer'] })).toEqual({
    saved: true,
    list: original,
  });
});

it('treats an identical concurrent edit as saved, without dropping a separate block', async () => {
  const expected = { titles: ['Trailer'], sites: ['private.invalid'] };
  store.set('settings', { blocklist: expected });
  expect(await saveBlocklist(EMPTY_BLOCKLIST, { ...EMPTY_BLOCKLIST, titles: ['Trailer'] })).toEqual(
    { saved: true, list: expected },
  );
  expect(await blocklist()).toEqual(expected);
});
