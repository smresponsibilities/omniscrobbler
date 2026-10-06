import { beforeEach, describe, expect, it, vi } from 'vitest';

const { store } = vi.hoisted(() => ({
  store: new Map<string, unknown>(),
}));

vi.mock('wxt/browser', () => ({
  browser: {
    storage: {
      local: {
        async get(key: string) {
          return store.has(key) ? { [key]: store.get(key) } : {};
        },
        async set(entries: Record<string, unknown>) {
          for (const [key, value] of Object.entries(entries)) {
            store.set(key, value);
          }
        },
        async remove(key: string) {
          store.delete(key);
        },
      },
    },
  },
}));

import { createTrakt } from './trakt';
import type { ScrobbleEvent } from '../types';

/** Recorded-shape fixture responses from api.trakt.tv (ARCHITECTURE.md section 3a). */
const FIXTURES = {
  deviceCode: {
    device_code: 'dc_abc',
    user_code: '5055CC52',
    verification_url: 'https://trakt.tv/activate',
    expires_in: 600,
    interval: 1,
  },
  tokenPending: { error: 'pending' },
  tokenSuccess: {
    access_token: 'at_1',
    refresh_token: 'rt_1',
    expires_in: 7776000,
  },
  refreshed: {
    access_token: 'at_2',
    refresh_token: 'rt_2',
    expires_in: 7776000,
  },
  searchMovie: [
    {
      type: 'movie',
      score: 9,
      movie: {
        title: 'Some Movie',
        year: 2010,
        ids: { trakt: 100, tmdb: 200, imdb: 'tt0000001' },
      },
    },
  ],
  searchShow: [
    {
      type: 'show',
      score: 8,
      show: { title: 'Series X', year: 2020, ids: { trakt: 300 } },
    },
  ],
};

function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

type Call = { url: string; init: RequestInit };

function makeDeps(responses: Array<Response | Error>) {
  const calls: Call[] = [];
  let step = 0;
  const fetchImpl = vi.fn(async (url: string | URL, init?: RequestInit): Promise<Response> => {
    calls.push({ url: String(url), init: init ?? {} });
    const next = responses[step];
    step += 1;
    // Running out of canned responses is a test bug, not a transport failure.
    if (next === undefined) throw new Error('ran out of canned responses');
    if (next instanceof Error) throw next;
    return next;
  });
  // Sleep resolves instantly; polling cadence is asserted via call counts instead.
  const sleepImpl = vi.fn(async () => {});
  const nowImpl = () => 1_700_000_000_000;
  return { calls, fetchImpl, sleepImpl, nowImpl };
}

/** The nth recorded call. A missing one is a test bug, so it throws instead of reading undefined. */
function callAt(calls: Call[], index: number): Call {
  const call = calls[index];
  if (!call) throw new Error(`expected a recorded call at index ${index}`);
  return call;
}

function event(kind: 'movie' | 'show'): ScrobbleEvent {
  return {
    id: 'evt-1',
    state: {
      connectorId: 'generic-video',
      kind,
      url: 'https://example.com',
      rawTitle: 'whatever',
      progress: 1,
      paused: false,
      capturedAt: 1,
    },
    status: 'queued',
    attempts: 0,
    delivered: {},
    createdAt: 1,
    resolved: {
      kind,
      title: 'Some Movie',
      year: 2010,
      ids: { imdb: 'tt0000001', tmdb: 200, trakt: 100 },
      confidence: 1,
      source: 'cache',
    },
  };
}

beforeEach(() => store.clear());

describe('connect (device code flow)', () => {
  it('surfaces the user code, then polls until tokens arrive and stores them', async () => {
    const deps = makeDeps([
      jsonResponse(200, FIXTURES.deviceCode),
      jsonResponse(400, FIXTURES.tokenPending),
      jsonResponse(200, FIXTURES.tokenSuccess),
    ]);
    const trakt = createTrakt({ ...deps });
    const shown: Array<{ user_code: string; verification_url: string }> = [];
    await trakt.connect((info) => void shown.push(info));
    expect(shown).toEqual([
      { user_code: '5055CC52', verification_url: 'https://trakt.tv/activate' },
    ]);
    // code request, one pending poll, one success poll
    expect(deps.calls.map((c) => c.url)).toEqual([
      'https://api.trakt.tv/oauth/device/code',
      'https://api.trakt.tv/oauth/device/token',
      'https://api.trakt.tv/oauth/device/token',
    ]);
    expect(store.get('backends:trakt')).toMatchObject({
      accessToken: 'at_1',
      refreshToken: 'rt_1',
    });
    await expect(trakt.isConnected()).resolves.toBe(true);
  });

  it('surfaces expiry as a retryable error, not a crash', async () => {
    const pending = jsonResponse(400, FIXTURES.tokenPending);
    const deps = makeDeps([jsonResponse(200, FIXTURES.deviceCode), ...Array(20).fill(pending)]);
    // The injected clock jumps one minute forward per read, so the ~10-minute device-code
    // window burns through in a handful of no-op sleeps and the loop must exit by deadline.
    let tick = 1_700_000_000_000;
    const trakt = createTrakt({ ...deps, nowImpl: () => (tick += 60_000) });
    await expect(trakt.connect()).rejects.toThrow(/expire|timed out/i);
    await expect(trakt.isConnected()).resolves.toBe(false);
  });

  it('sends the required headers and body on the code request', async () => {
    const deps = makeDeps([
      jsonResponse(200, FIXTURES.deviceCode),
      jsonResponse(200, FIXTURES.tokenSuccess),
    ]);
    const trakt = createTrakt({ ...deps });
    await trakt.connect();
    const code = callAt(deps.calls, 0);
    expect(code.init.method).toBe('POST');
    expect(JSON.parse(String(code.init.body))).toEqual({ client_id: 'REPLACE_ME' });
  });
});

describe('search', () => {
  it('maps movie results into ResolvedMedia', async () => {
    const deps = makeDeps([jsonResponse(200, FIXTURES.searchMovie)]);
    const trakt = createTrakt({ ...deps });
    const [result] = await trakt.search('some movie', 'movie');
    expect(result).toMatchObject({
      kind: 'movie',
      title: 'Some Movie',
      year: 2010,
      ids: { trakt: 100, tmdb: 200, imdb: 'tt0000001' },
    });
    expect(callAt(deps.calls, 0).url).toBe('https://api.trakt.tv/search/movie?query=some%20movie');
  });

  it('routes shows to /search/show', async () => {
    const deps = makeDeps([jsonResponse(200, FIXTURES.searchShow)]);
    const trakt = createTrakt({ ...deps });
    const results = await trakt.search('series x', 'show');
    expect(results[0]).toMatchObject({ kind: 'show', title: 'Series X', year: 2020 });
    expect(callAt(deps.calls, 0).url).toBe('https://api.trakt.tv/search/show?query=series%20x');
  });
});

describe('scrobble', () => {
  it('posts exactly one /scrobble/stop with progress 100 and movie ids', async () => {
    store.set('backends:trakt', {
      accessToken: 'at_1',
      refreshToken: 'rt_1',
      expiresAt: Date.now() + 86_400_000,
    });
    const deps = makeDeps([jsonResponse(201, {})]);
    const trakt = createTrakt({ ...deps });
    await trakt.scrobble(event('movie'));
    expect(deps.calls).toHaveLength(1);
    const call = callAt(deps.calls, 0);
    expect(call.url).toBe('https://api.trakt.tv/scrobble/stop');
    const body = JSON.parse(String(call.init.body));
    expect(body.progress).toBe(100);
    expect(body.movie.ids).toEqual({ imdb: 'tt0000001', tmdb: 200, trakt: 100 });
    const headers = call.init.headers as Record<string, string>;
    expect(headers['trakt-api-version']).toBe('2');
    expect(headers['trakt-api-key']).toBe('REPLACE_ME');
    expect(headers.Authorization).toBe('Bearer at_1');
  });

  it('uses episode ids for shows', async () => {
    store.set('backends:trakt', {
      accessToken: 'at_1',
      refreshToken: 'rt_1',
      expiresAt: Date.now() + 86_400_000,
    });
    const e = event('show');
    e.resolved = {
      kind: 'show',
      title: 'Series X',
      ids: { tvdb: 555, trakt: 300 },
      confidence: 1,
      source: 'cache',
    };
    e.state.season = 1;
    e.state.episode = 2;
    const deps = makeDeps([jsonResponse(201, {})]);
    const trakt = createTrakt({ ...deps });
    await trakt.scrobble(e);
    const body = JSON.parse(String(callAt(deps.calls, 0).init.body));
    expect(body.movie).toBeUndefined();
    expect(body.episode.ids).toEqual({ tvdb: 555, trakt: 300 });
  });

  it('refreshes once on 401 and retries; a second 401 disconnects', async () => {
    store.set('backends:trakt', {
      accessToken: 'stale',
      refreshToken: 'rt_old',
      expiresAt: Date.now() + 86_400_000,
    });
    const deps = makeDeps([
      jsonResponse(401, {}),
      jsonResponse(200, FIXTURES.refreshed),
      jsonResponse(201, {}),
    ]);
    const trakt = createTrakt({ ...deps });
    await trakt.scrobble(event('movie'));
    expect(callAt(deps.calls, 1).url).toBe('https://api.trakt.tv/oauth/token');
    expect(JSON.parse(String(callAt(deps.calls, 1).init.body))).toEqual({
      refresh_token: 'rt_old',
      client_id: 'REPLACE_ME',
      client_secret: 'REPLACE_ME',
      grant_type: 'refresh_token',
    });
    expect(store.get('backends:trakt')).toMatchObject({ accessToken: 'at_2' });

    // Second life: refresh itself 401s → tokens cleared, HttpError(401) raised.
    const dead = makeDeps([jsonResponse(401, {}), jsonResponse(401, {})]);
    const broken = createTrakt({ ...dead });
    await expect(broken.scrobble(event('movie'))).rejects.toMatchObject({ status: 401 });
    expect(store.has('backends:trakt')).toBe(false);
  });

  it('raises HttpError with Retry-After on 429 and lets the queue schedule it', async () => {
    store.set('backends:trakt', {
      accessToken: 'at_1',
      refreshToken: 'rt_1',
      expiresAt: Date.now() + 86_400_000,
    });
    const deps = makeDeps([jsonResponse(429, {}, { 'Retry-After': '120' })]);
    const trakt = createTrakt({ ...deps });
    await expect(trakt.scrobble(event('movie'))).rejects.toMatchObject({
      status: 429,
      retryAfter: 120,
    });
    expect(deps.calls).toHaveLength(1); // no internal retry
  });
});
