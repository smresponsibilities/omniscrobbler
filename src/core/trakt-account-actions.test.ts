import { beforeEach, describe, expect, it, vi } from 'vitest';
import { appConfig } from '../../app.config';

const { store } = vi.hoisted(() => ({ store: new Map<string, unknown>() }));

vi.mock('wxt/browser', async () => ({
  browser: {
    storage: (await import('../test/fake-storage')).fakeStorage(store),
  },
}));

import {
  TRAKT_ACTION_KEY,
  applyTraktAccountAction,
  inspectTraktAccountAction,
  planTraktAccountAction,
  traktAccountPreview,
  type TraktAccountPreview,
  type TraktTarget,
} from './trakt-account-actions';

const target: TraktTarget = { kind: 'movie', ids: { trakt: 100, imdb: 'tt0000001' } };
const accountId = 'account-a';

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function server() {
  const state: { ratings: unknown[]; favourites: unknown[]; failNextMutation?: boolean } = {
    ratings: [{ rating: 7, type: 'movie', movie: { ids: { trakt: 100, imdb: 'tt0000001' } } }],
    favourites: [],
  };
  const calls: Array<{ url: string; method: string; body?: unknown }> = [];
  const fetchImpl = vi.fn(async (url: string | URL, init?: RequestInit) => {
    const method = (init?.method ?? 'GET').toUpperCase();
    const parsedBody = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url: String(url), method, body: parsedBody });
    const path = new URL(String(url)).pathname;
    if (method === 'GET' && path === '/sync/ratings/movies')
      return jsonResponse(200, state.ratings);
    if (method === 'GET' && path === '/sync/ratings/shows') return jsonResponse(200, []);
    if (method === 'GET' && path === '/sync/favorites/movies')
      return jsonResponse(200, state.favourites);
    if (method === 'GET' && path === '/sync/favorites/shows') return jsonResponse(200, []);
    if (method === 'POST' && state.failNextMutation) throw new Error('network lost');
    if (method === 'POST' && path === '/sync/ratings') {
      for (const row of (parsedBody?.movies ?? []) as Array<{
        ids: { trakt?: number };
        rating: number;
      }>) {
        state.ratings = state.ratings.filter(
          (entry) =>
            (entry as { movie: { ids: { trakt?: number } } }).movie.ids.trakt !== row.ids.trakt,
        );
        if (row.rating > 0)
          state.ratings.push({ rating: row.rating, type: 'movie', movie: { ids: row.ids } });
      }
      return jsonResponse(201, { added: { movies: 1 } });
    }
    if (method === 'POST' && path === '/sync/favorites') {
      state.favourites = parsedBody.movies.map((row: { ids: unknown }) => ({
        type: 'movie',
        movie: { ids: row.ids },
      }));
      return jsonResponse(201, { added: { movies: 1 } });
    }
    if (method === 'POST' && path === '/sync/favorites/remove') {
      state.favourites = [];
      return jsonResponse(200, { removed: { movies: 1 } });
    }
    throw new Error('unexpected request ' + method + ' ' + path);
  });
  return { state, calls, fetchImpl };
}

beforeEach(() => {
  store.clear();
  appConfig.clients.trakt.clientId = 'fixture-trakt';
  store.set('backends:trakt', {
    accessToken: 'at',
    accountId,
    expiresAt: Date.now() + 60_000,
  });
  vi.unstubAllGlobals();
});

describe('separate Trakt rating and favourite operations', () => {
  it('matches a target by shared provider ids and rejects conflicting or duplicate rows', () => {
    const preview = traktAccountPreview(
      [{ rating: 7, movie: { ids: { trakt: 100, imdb: 'tt0000001', tmdb: 2 } } }],
      [{ movie: { ids: { trakt: 100 } } }],
      target,
      accountId,
    );
    expect(preview).toEqual({ target, accountId, rating: 7, favourite: true });
    expect(() =>
      traktAccountPreview(
        [{ rating: 7, movie: { ids: { trakt: 100, imdb: 'tt9999999' } } }],
        [],
        target,
        accountId,
      ),
    ).toThrow();
    expect(() =>
      traktAccountPreview(
        [
          { rating: 7, movie: { ids: { trakt: 100 } } },
          { rating: 8, movie: { ids: { trakt: 100 } } },
        ],
        [],
        target,
        accountId,
      ),
    ).toThrow();
    expect(() => traktAccountPreview({}, [], target, accountId)).toThrow();
    expect(() =>
      traktAccountPreview([], [], { kind: 'movie', ids: { trakt: -1 } }, accountId),
    ).toThrow();
    expect(() => traktAccountPreview([], [], target, '')).toThrow();
  });

  it('plans only rating or favourite mutations without progress or history fields', () => {
    const preview: TraktAccountPreview = { target, accountId, rating: 7, favourite: false };
    expect(planTraktAccountAction(preview, { kind: 'rating', value: 7 })).toBeUndefined();
    expect(planTraktAccountAction(preview, { kind: 'favourite', value: false })).toBeUndefined();
    const rating = planTraktAccountAction(preview, { kind: 'rating', value: 9 });
    expect(rating).toEqual({
      method: 'POST',
      path: '/sync/ratings',
      body: { movies: [{ ids: target.ids, rating: 9 }] },
    });
    expect(JSON.stringify(rating)).not.toMatch(/progress|history|watched/);
    expect(planTraktAccountAction(preview, { kind: 'rating', value: 0 })?.body).toEqual({
      movies: [{ ids: target.ids, rating: 0 }],
    });
    expect(planTraktAccountAction(preview, { kind: 'favourite', value: true })).toEqual({
      method: 'POST',
      path: '/sync/favorites',
      body: { movies: [{ ids: target.ids }] },
    });
    expect(
      planTraktAccountAction({ ...preview, favourite: true }, { kind: 'favourite', value: false }),
    ).toEqual({
      method: 'POST',
      path: '/sync/favorites/remove',
      body: { movies: [{ ids: target.ids }] },
    });
    expect(() => planTraktAccountAction(preview, { kind: 'rating', value: 11 })).toThrow();
    expect(() => planTraktAccountAction(preview, { kind: 'rating', value: 7.5 })).toThrow();
  });

  it('reads the connected account values and applies only differing values with confirmation', async () => {
    const fake = server();
    vi.stubGlobal('fetch', fake.fetchImpl);
    const preview = await inspectTraktAccountAction(target);
    expect(preview).toEqual({ target, accountId, rating: 7, favourite: false });
    expect(await applyTraktAccountAction(preview, { kind: 'rating', value: 7 })).toBe('unchanged');
    expect(await applyTraktAccountAction(preview, { kind: 'rating', value: 9 })).toBe('confirmed');
    const refreshed = await inspectTraktAccountAction(target);
    expect(refreshed.rating).toBe(9);
    expect(await applyTraktAccountAction(refreshed, { kind: 'favourite', value: true })).toBe(
      'confirmed',
    );
    expect((await inspectTraktAccountAction(target)).favourite).toBe(true);
    const mutations = fake.calls.filter((call) => call.method === 'POST');
    expect(mutations.map((call) => call.url)).toEqual([
      'https://api.trakt.tv/sync/ratings',
      'https://api.trakt.tv/sync/favorites',
    ]);
    expect(mutations[0]?.body).toEqual({ movies: [{ ids: target.ids, rating: 9 }] });
    const receipts = store.get(TRAKT_ACTION_KEY) as Array<{ outcome: string }>;
    expect(receipts.filter((row) => row.outcome === 'confirmed')).toHaveLength(2);
  });

  it('keeps an uncertain mutation blocked from replay after a transport failure', async () => {
    const fake = server();
    fake.state.failNextMutation = true;
    vi.stubGlobal('fetch', fake.fetchImpl);
    const preview = await inspectTraktAccountAction(target);
    expect(await applyTraktAccountAction(preview, { kind: 'rating', value: 9 })).toBe('uncertain');
    fake.state.failNextMutation = false;
    const before = fake.calls.filter((call) => call.method === 'POST').length;
    await expect(applyTraktAccountAction(preview, { kind: 'rating', value: 9 })).rejects.toThrow(
      /uncertain/i,
    );
    expect(fake.calls.filter((call) => call.method === 'POST').length).toBe(before);
  });

  it('refuses a stale preview or changed account before any mutation', async () => {
    const fake = server();
    vi.stubGlobal('fetch', fake.fetchImpl);
    const preview = await inspectTraktAccountAction(target);
    fake.state.ratings = [{ rating: 5, movie: { ids: { trakt: 100 } } }];
    await expect(applyTraktAccountAction(preview, { kind: 'rating', value: 9 })).rejects.toThrow(
      /changed/i,
    );
    expect(fake.calls.filter((call) => call.method === 'POST')).toHaveLength(0);
    store.set('backends:trakt', {
      accessToken: 'at-2',
      accountId: 'account-b',
      expiresAt: Date.now() + 60_000,
    });
    await expect(applyTraktAccountAction(preview, { kind: 'rating', value: 9 })).rejects.toThrow(
      /changed/i,
    );
  });

  it('requires a connected, unexpired Trakt account', async () => {
    store.delete('backends:trakt');
    vi.stubGlobal('fetch', server().fetchImpl);
    await expect(inspectTraktAccountAction(target)).rejects.toThrow(/Connect Trakt/i);
    store.set('backends:trakt', { accessToken: 'at', accountId, expiresAt: 1 });
    await expect(inspectTraktAccountAction(target)).rejects.toThrow(/Connect Trakt/i);
  });
});
