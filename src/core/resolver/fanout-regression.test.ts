import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Backend, MediaKind, ResolvedMedia, ScrobbleEvent } from '../../types';
import { confirmChoice, discardAsNotMedia } from '../confirmation';
import { deleteHistoryEntry } from '../history';
import { resolveEvent } from './index';
import { bestScore } from './score';
import { cleanTitle } from './clean';
import {
  CACHE_LIMIT,
  CACHE_TTL_MS,
  decisionKey,
  readCache,
  resolutionKey,
  writeCache,
} from './cache';

const { store } = vi.hoisted(() => ({ store: new Map<string, unknown>() }));

vi.mock('wxt/browser', async () => ({
  browser: {
    storage: (await import('../../test/fake-storage')).fakeStorage(store),
  },
}));

function event(title = 'One Piece', kind: MediaKind = 'anime'): ScrobbleEvent {
  return {
    id: 'fixture-occurrence',
    state: {
      connectorId: 'fixture',
      kind,
      rawTitle: title,
      url: 'https://example.com/watch',
      progress: 1,
      paused: false,
      capturedAt: 1,
    },
    status: 'pending',
    attempts: 0,
    delivered: {},
    createdAt: 1,
  };
}

function result(ids: ResolvedMedia['ids'], overrides: Partial<ResolvedMedia> = {}): ResolvedMedia {
  return {
    kind: 'anime',
    title: 'One Piece',
    year: 1999,
    ids,
    confidence: 1,
    source: 'search',
    ...overrides,
  };
}

function backend(id: string, rows: ResolvedMedia[], kind: MediaKind = 'anime') {
  const search = vi.fn(async () => rows);
  const adapter: Backend = {
    id,
    supports: [kind],
    isConnected: async () => true,
    connect: async () => {},
    disconnect: async () => {},
    search,
    scrobble: async () => {},
  };
  return { adapter, search };
}

beforeEach(() => store.clear());

describe('DEF-015 resolver identity and precedence', () => {
  it('holds equally plausible same-title works for user review rather than choosing the first', async () => {
    const a = backend('anilist', [
      result({ anilist: 21 }),
      result({ anilist: 99 }, { year: 2024 }),
    ]);
    const resolved = await resolveEvent(event(), { candidates: [a.adapter] });
    expect(resolved.resolved).toBeUndefined();
    expect(resolved.needsConfirmation).toBe(true);
  });

  it('does not reuse a cached resolution with a conflicting known year', async () => {
    const first = event();
    await writeCache(first.state, result({ anilist: 21 }));
    const next = { ...first.state, year: 2024 };
    expect(await readCache(next)).toBeUndefined();
  });

  it('does not share known source decisions between two same-title videos', async () => {
    const first = {
      ...event('Same title', 'movie').state,
      connectorId: 'youtube',
      url: 'https://youtube.com/watch?v=first',
    };
    const second = { ...first, url: 'https://youtube.com/watch?v=second' };
    const media = result({ tmdb: 21 }, { kind: 'movie', title: 'Same title' });
    await writeCache(first, media);
    expect(await readCache(second)).toBeUndefined();
    expect(decisionKey('alias', first)).not.toBe(decisionKey('alias', second));
    expect(decisionKey('not-media', first)).not.toBe(decisionKey('not-media', second));
    expect(resolutionKey({ ...first, rawTitle: 'Renamed' })).toBe(resolutionKey(first));
  });

  it('merges independently confirmed AniList and MAL IDs', async () => {
    const a = backend('anilist', [result({ anilist: 21 })]);
    const b = backend('mal', [result({ mal: 42 })]);
    const resolved = await resolveEvent(event(), { candidates: [a.adapter, b.adapter] });
    expect(a.search).toHaveBeenCalledTimes(1);
    expect(b.search).toHaveBeenCalledTimes(1);
    expect(resolved.resolved?.ids).toMatchObject({ anilist: 21, mal: 42 });
  });

  it('merges NeoDB and Hardcover IDs for the same reading work', async () => {
    const a = backend('neodb', [result({ neodb: 'fixture|1' }, { kind: 'novel' })], 'novel');
    const b = backend('hardcover', [result({ hardcover: 7 }, { kind: 'novel' })], 'novel');
    const resolved = await resolveEvent(event('One Piece', 'novel'), {
      candidates: [a.adapter, b.adapter],
    });
    expect(resolved.resolved?.ids).toMatchObject({ neodb: 'fixture|1', hardcover: 7 });
  });

  it('does not merge same-title remakes with conflicting known years', async () => {
    const a = backend('anilist', [result({ anilist: 21 })]);
    const b = backend('mal', [result({ mal: 42 }, { year: 2024 })]);
    const resolved = await resolveEvent(event(), { candidates: [a.adapter, b.adapter] });
    expect(b.search).toHaveBeenCalledTimes(1);
    expect(resolved.resolved?.ids).not.toHaveProperty('mal');
  });

  it('stops searching once existing IDs cover every destination', async () => {
    const media = result({ simkl: 1, imdb: 'tt0000001', tmdb: 2 }, { kind: 'movie' });
    const a = backend('simkl', [media], 'movie');
    const b = backend('trakt', [], 'movie');
    await resolveEvent(event('One Piece', 'movie'), { candidates: [a.adapter, b.adapter] });
    expect(a.search).toHaveBeenCalledTimes(1);
    expect(b.search).not.toHaveBeenCalled();
  });

  it('honors not-media before a stale cached resolution', async () => {
    store.set('resolve:fixture:one piece', result({ anilist: 21 }));
    store.set('not-media:one piece', true);
    expect(await resolveEvent(event(), { candidates: [] })).toMatchObject({ notMedia: true });
  });

  it('honors a user alias before a stale cached resolution', async () => {
    store.set('resolve:fixture:one piece', result({ anilist: 21 }));
    const alias = result({ anilist: 99 }, { source: 'user' });
    store.set('alias:one piece', alias);
    expect((await resolveEvent(event(), { candidates: [] })).resolved).toEqual(alias);
  });

  it('does not reuse a cached anime identity for a movie of the same title', async () => {
    store.set('resolve:fixture:one piece', result({ anilist: 21 }));
    const a = backend('trakt', [result({ tmdb: 3 }, { kind: 'movie' })], 'movie');
    const resolved = await resolveEvent(event('One Piece', 'movie'), { candidates: [a.adapter] });
    expect(a.search).toHaveBeenCalledTimes(1);
    expect(resolved.resolved?.kind).toBe('movie');
  });

  it('does not penalize the current episode as a mismatched series total', async () => {
    const entry = event();
    entry.state.episode = 2;
    const media = { ...result({ anilist: 21 }), episodes: 24 };
    const a = backend('anilist', [media]);
    const resolved = await resolveEvent(entry, { candidates: [a.adapter] });
    expect(resolved.resolved?.ids.anilist).toBe(21);
  });

  it('penalizes a wrong year even if the episode count matches', () => {
    const media = { title: 'One Piece', year: 1999, episodes: 24 };
    expect(bestScore('One Piece', media, { year: 2024, episodes: 24 }).score).toBeLessThan(0.85);
  });

  it.each(['Sword Art Online', 'Read or Die'])('preserves the literal title %s', (title) => {
    expect(cleanTitle(title)).toBe(title);
  });

  it('retains numbered anime seasons in the search query', async () => {
    const a = backend('anilist', []);
    await resolveEvent(event('Attack on Titan Season 2'), { candidates: [a.adapter] });
    expect(a.search).toHaveBeenCalledWith('Attack on Titan Season 2', 'anime');
  });

  it('invalidates matching cache entries after explicit confirmation', async () => {
    const entry = { ...event(), status: 'needs-confirmation' as const };
    store.set('history', [entry]);
    store.set('resolve:fixture:one piece', result({ anilist: 21 }));
    const choice = result({ anilist: 99 });
    await Promise.all([confirmChoice(entry, choice), confirmChoice(entry, choice)]);
    expect(store.has('resolve:fixture:one piece')).toBe(false);
    expect(store.get('queue')).toHaveLength(1);
    expect(store.get('history')).toEqual([
      expect.objectContaining({
        resolved: expect.objectContaining({ ids: { anilist: 99 }, source: 'user' }),
      }),
    ]);
  });

  it('invalidates matching cache entries when the user rejects a title', async () => {
    const entry = { ...event(), status: 'needs-confirmation' as const };
    store.set('history', [entry]);
    store.set('resolve:fixture:one piece', result({ anilist: 21 }));
    await discardAsNotMedia(entry);
    expect(store.has('resolve:fixture:one piece')).toBe(false);
    expect(store.get('history')).toEqual([]);
  });

  it('does not resurrect a deleted pending row when a late search needs confirmation', async () => {
    const entry = event();
    store.set('history', [entry]);
    const a = backend('anilist', []);
    a.adapter.search = async () => {
      await deleteHistoryEntry(entry.id);
      return [];
    };
    await resolveEvent(entry, { candidates: [a.adapter] });
    expect(store.get('history')).toEqual([]);
    expect(store.get('queue')).toEqual([]);
  });
});

describe('DEF-015 cache boundaries', () => {
  it('hits before the TTL and searches again just after expiry, regardless of recent access', async () => {
    const entry = event();
    const old = result({ anilist: 21 });
    const fresh = result({ anilist: 99 });
    const key = resolutionKey(entry.state);
    store.set('resolveCache', {
      [key]: { media: old, cachedAt: 0, accessedAt: 0, ruleRevision: 'initial' },
    });
    const a = backend('anilist', [fresh]);
    const now = vi.spyOn(Date, 'now').mockReturnValue(CACHE_TTL_MS - 1);
    try {
      expect((await resolveEvent(entry, { candidates: [a.adapter] })).resolved).toEqual(old);
      expect(a.search).not.toHaveBeenCalled();
      now.mockReturnValue(CACHE_TTL_MS + 1);
      expect((await resolveEvent(entry, { candidates: [a.adapter] })).resolved?.ids).toEqual({
        anilist: 99,
      });
      expect(a.search).toHaveBeenCalledTimes(1);
      expect(store.get('resolveCache')).toMatchObject({
        [key]: { media: fresh, cachedAt: CACHE_TTL_MS + 1, accessedAt: CACHE_TTL_MS + 1 },
      });
    } finally {
      now.mockRestore();
    }
  });

  it('expires at the exact TTL boundary', async () => {
    const state = event().state;
    await writeCache(state, result({ anilist: 21 }), 0);
    expect(await readCache(state, CACHE_TTL_MS)).toBeUndefined();
    expect(store.get('resolveCache')).toEqual({});
  });

  it('evicts the second-oldest entry when the oldest was just accessed', async () => {
    const states = Array.from({ length: CACHE_LIMIT + 1 }, (_, i) => event('Work ' + i).state);
    const media = result({ anilist: 21 });
    store.set(
      'resolveCache',
      Object.fromEntries(
        states
          .slice(0, CACHE_LIMIT)
          .map((state, i) => [
            resolutionKey(state),
            { media, cachedAt: i, accessedAt: i, ruleRevision: 'initial' },
          ]),
      ),
    );
    expect(await readCache(states[0]!, CACHE_LIMIT)).toEqual(media);
    await writeCache(states[CACHE_LIMIT]!, media, CACHE_LIMIT + 1);
    const stored = store.get('resolveCache') as Record<string, unknown>;
    expect(Object.keys(stored)).toHaveLength(1000);
    expect(stored[resolutionKey(states[0]!)]).toBeDefined();
    expect(stored[resolutionKey(states[1]!)]).toBeUndefined();
    expect(stored[resolutionKey(states[CACHE_LIMIT]!)]).toBeDefined();
  });
});
