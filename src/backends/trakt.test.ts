import { beforeEach, describe, expect, it, vi } from 'vitest';
import { appConfig } from '../../app.config';

const { store } = vi.hoisted(() => ({
  store: new Map<string, unknown>(),
}));

vi.mock('wxt/browser', async () => ({
  browser: {
    storage: (await import('../test/fake-storage')).fakeStorage(store),
    identity: { getRedirectURL: () => 'https://ext-id.chromiumapp.org/' },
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

beforeEach(() => {
  store.clear();
  appConfig.clients.trakt.clientId = 'fixture-trakt';
  appConfig.clients.trakt.clientSecret = 'fixture-trakt-secret';
});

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
      'https://auth.trakt.tv/oauth/device/code',
      'https://auth.trakt.tv/oauth/device/token',
      'https://auth.trakt.tv/oauth/device/token',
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
    expect(JSON.parse(String(code.init.body))).toEqual({ client_id: 'fixture-trakt' });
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
  it('posts exactly one /sync/history with occurrence timestamp and movie ids', async () => {
    store.set('backends:trakt', {
      accessToken: 'at_1',
      refreshToken: 'rt_1',
      expiresAt: Date.now() + 86_400_000,
    });
    const deps = makeDeps([jsonResponse(201, { added: { movies: 1 } })]);
    const trakt = createTrakt({ ...deps });
    await trakt.scrobble(event('movie'));
    expect(deps.calls).toHaveLength(1);
    const call = callAt(deps.calls, 0);
    expect(call.url).toBe('https://api.trakt.tv/sync/history');
    const body = JSON.parse(String(call.init.body));
    expect(body.movies).toEqual([
      { ids: { imdb: 'tt0000001', tmdb: 200, trakt: 100 }, watched_at: new Date(1).toISOString() },
    ]);
    const headers = call.init.headers as Record<string, string>;
    expect(headers['trakt-api-version']).toBe('2');
    expect(headers['trakt-api-key']).toBe('fixture-trakt');
    expect(headers.Authorization).toBe('Bearer at_1');
  });

  it('uses parent show ids with explicit episode coordinates', async () => {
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
    const deps = makeDeps([jsonResponse(201, { added: { episodes: 1 } })]);
    const trakt = createTrakt({ ...deps });
    await trakt.scrobble(e);
    const body = JSON.parse(String(callAt(deps.calls, 0).init.body));
    expect(body.movies).toBeUndefined();
    expect(body.shows).toEqual([
      {
        ids: { tvdb: 555, trakt: 300 },
        seasons: [{ number: 1, episodes: [{ number: 2, watched_at: new Date(1).toISOString() }] }],
      },
    ]);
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
      jsonResponse(201, { added: { movies: 1 } }),
    ]);
    const trakt = createTrakt({ ...deps });
    await trakt.scrobble(event('movie'));
    expect(callAt(deps.calls, 1).url).toBe('https://auth.trakt.tv/oauth/token');
    expect(JSON.parse(String(callAt(deps.calls, 1).init.body))).toEqual({
      refresh_token: 'rt_old',
      client_id: 'fixture-trakt',
      client_secret: 'fixture-trakt-secret',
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

describe('DEF-020 Trakt contract-shape verification (mocked transport)', () => {
  it('uses the current auth host for device code and poll, surfacing the supplied URL', async () => {
    const code = { ...FIXTURES.deviceCode, verification_url: 'https://auth.trakt.tv/activate' };
    const deps = makeDeps([jsonResponse(200, code), jsonResponse(200, FIXTURES.tokenSuccess)]);
    const onUserCode = vi.fn();
    await createTrakt(deps).connect(onUserCode);
    expect(onUserCode).toHaveBeenCalledWith({
      user_code: code.user_code,
      verification_url: code.verification_url,
    });
    expect(deps.calls.map((call) => call.url)).toEqual([
      'https://auth.trakt.tv/oauth/device/code',
      'https://auth.trakt.tv/oauth/device/token',
    ]);
  });

  it('adds a movie to history with the durable occurrence timestamp', async () => {
    store.set('backends:trakt', { accessToken: 'at_fixture' });
    const deps = makeDeps([jsonResponse(201, { added: { movies: 1, episodes: 0 } })]);
    const e = event('movie');
    e.createdAt = 1_700_000_000_000;
    await createTrakt(deps).scrobble(e);
    const call = callAt(deps.calls, 0);
    expect(call.url).toBe('https://api.trakt.tv/sync/history');
    expect(call.init.method).toBe('POST');
    expect(JSON.parse(String(call.init.body))).toMatchObject({
      movies: [{ ids: e.resolved?.ids, watched_at: new Date(e.createdAt).toISOString() }],
    });
  });

  it('uses parent show IDs and explicit season and episode coordinates', async () => {
    store.set('backends:trakt', { accessToken: 'at_fixture' });
    const deps = makeDeps([jsonResponse(201, { added: { movies: 0, episodes: 1 } })]);
    const e = event('show');
    e.state.season = 2;
    e.state.episode = 4;
    e.createdAt = 1_700_000_000_000;
    e.resolved = { ...e.resolved!, ids: { trakt: 300, tvdb: 555 } };
    await createTrakt(deps).scrobble(e);
    const call = callAt(deps.calls, 0);
    expect(call.url).toBe('https://api.trakt.tv/sync/history');
    expect(JSON.parse(String(call.init.body))).toMatchObject({
      shows: [
        {
          ids: { trakt: 300, tvdb: 555 },
          seasons: [
            {
              number: 2,
              episodes: [{ number: 4, watched_at: new Date(e.createdAt).toISOString() }],
            },
          ],
        },
      ],
    });
  });

  it('does not send a history mutation for an ambiguous missing season', async () => {
    store.set('backends:trakt', { accessToken: 'at_fixture' });
    const deps = makeDeps([jsonResponse(201, { added: { movies: 1 } })]);
    const e = event('show');
    e.state.episode = 4;
    await createTrakt(deps)
      .scrobble(e)
      .catch((error: unknown) => expect(error).toMatchObject({ status: 400 }));
    expect(deps.calls).toHaveLength(0);
  });

  it('remains connected with an expired access token and usable refresh token', async () => {
    const deps = makeDeps([]);
    store.set('backends:trakt', {
      accessToken: 'at_old',
      refreshToken: 'rt_old',
      expiresAt: deps.nowImpl() - 1,
    });
    expect(await createTrakt(deps).isConnected()).toBe(true);
  });

  it('refreshes on the auth host and persists provider-issued expiry and rotation', async () => {
    const deps = makeDeps([
      jsonResponse(401, {}),
      jsonResponse(200, { ...FIXTURES.refreshed, created_at: 1700000100, expires_in: 604800 }),
      jsonResponse(201, { added: { movies: 1, episodes: 0 } }),
    ]);
    store.set('backends:trakt', {
      accessToken: 'at_old',
      refreshToken: 'rt_old',
      expiresAt: deps.nowImpl() + 1000,
    });
    await createTrakt(deps).scrobble(event('movie'));
    expect(deps.calls).toHaveLength(3);
    expect(callAt(deps.calls, 1).url).toBe('https://auth.trakt.tv/oauth/token');
    expect(store.get('backends:trakt')).toMatchObject({
      accessToken: 'at_2',
      refreshToken: 'rt_2',
      expiresAt: (1700000100 + 604800) * 1000,
    });
  });

  it('does not erase credentials when refresh itself is throttled', async () => {
    const deps = makeDeps([jsonResponse(401, {}), jsonResponse(429, {}, { 'Retry-After': '120' })]);
    const credentials = {
      accessToken: 'at_old',
      refreshToken: 'rt_old',
      expiresAt: deps.nowImpl() + 1000,
    };
    store.set('backends:trakt', credentials);
    await expect(createTrakt(deps).scrobble(event('movie'))).rejects.toMatchObject({
      status: 429,
      retryAfter: 120,
    });
    expect(store.get('backends:trakt')).toEqual(credentials);
  });

  it('stops before polling if the user cancels after the device code appears', async () => {
    const deps = makeDeps([
      jsonResponse(200, FIXTURES.deviceCode),
      jsonResponse(200, FIXTURES.tokenSuccess),
    ]);
    const adapter = createTrakt(deps);
    const controller = new AbortController();
    // Invoke the existing method with an optional signal for the intended public contract.
    // Reflect.apply keeps the red test compilable before the optional parameter is implemented.
    const connect = Reflect.apply(adapter.connect, adapter, [
      () => controller.abort(),
      controller.signal,
    ]) as Promise<void>;
    await expect(connect).rejects.toThrow(/cancel|abort/i);
    expect(deps.calls).toHaveLength(1);
    expect(store.has('backends:trakt')).toBe(false);
  });
});

describe('Trakt token concurrency and cancellation (contract-shape verification)', () => {
  it('serializes a single-use refresh across two adapter instances', async () => {
    const deps = makeDeps([
      jsonResponse(200, { ...FIXTURES.refreshed, created_at: 1700000000, expires_in: 604800 }),
      jsonResponse(200, []),
      jsonResponse(200, []),
    ]);
    store.set('backends:trakt', {
      accessToken: 'at_old',
      refreshToken: 'rt_old',
      expiresAt: deps.nowImpl() - 1,
    });
    await Promise.all([
      createTrakt(deps).search('Fixture A', 'movie'),
      createTrakt(deps).search('Fixture B', 'movie'),
    ]);
    expect(
      deps.calls.filter((call) => call.url === 'https://auth.trakt.tv/oauth/token'),
    ).toHaveLength(1);
    expect(
      deps.calls.slice(1).map((call) => new Headers(call.init.headers).get('authorization')),
    ).toEqual(['Bearer at_2', 'Bearer at_2']);
    expect(store.get('backends:trakt')).toMatchObject({
      refreshToken: 'rt_2',
      expiresAt: (1700000000 + 604800) * 1000,
    });
  });

  it('rejects a late successful device response after cancellation without storing tokens', async () => {
    const controller = new AbortController();
    const fetchImpl = vi.fn(async (url: string | URL) => {
      if (String(url).endsWith('/device/code')) return jsonResponse(200, FIXTURES.deviceCode);
      controller.abort();
      return jsonResponse(200, FIXTURES.tokenSuccess);
    });
    await expect(
      createTrakt({ fetchImpl, sleepImpl: async () => {} }).connect(() => {}, controller.signal),
    ).rejects.toThrow(/abort/i);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(store.has('backends:trakt')).toBe(false);
  });
});

describe('Trakt connection isolation', () => {
  it('rejects a superseded PKCE attempt and keeps the newer tokens', async () => {
    appConfig.clients.trakt.clientSecret = undefined;
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let firstLaunched!: () => void;
    const launched = new Promise<void>((resolve) => {
      firstLaunched = resolve;
    });
    let launches = 0;
    const calls: Call[] = [];
    const fetchImpl = vi.fn(async (url: string | URL, init?: RequestInit): Promise<Response> => {
      calls.push({ url: String(url), init: init ?? {} });
      const code = JSON.parse(String(init?.body)).code;
      return jsonResponse(
        200,
        code === 'code_second'
          ? { access_token: 'at_second', refresh_token: 'rt_second', expires_in: 7776000 }
          : { access_token: 'at_first', refresh_token: 'rt_first', expires_in: 7776000 },
      );
    });
    const launch = async ({ url }: { url: string }) => {
      launches += 1;
      const state = new URL(url).searchParams.get('state');
      if (launches === 1) {
        firstLaunched();
        await firstGate;
        return `https://ext-id.chromiumapp.org/?code=code_first&state=${state}`;
      }
      return `https://ext-id.chromiumapp.org/?code=code_second&state=${state}`;
    };
    const adapter = createTrakt({
      fetchImpl,
      launchWebAuthFlowImpl: launch,
      nowImpl: () => 1_700_000_000_000,
    });
    const first = adapter.connect();
    const rejection = expect(first).rejects.toThrow(/superseded/i);
    await launched;
    await adapter.connect();
    releaseFirst();
    await rejection;
    expect(store.get('backends:trakt')).toMatchObject({ accessToken: 'at_second' });
    expect(calls.filter((call) => call.url === 'https://auth.trakt.tv/oauth/token')).toHaveLength(
      1,
    );
  });

  it('rejects a superseded device-code flow and keeps the newer tokens', async () => {
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let heldFirst = false;
    const fetchImpl = vi.fn(async (url: string | URL, init?: RequestInit): Promise<Response> => {
      const target = String(url);
      if (target.endsWith('/device/code')) {
        return jsonResponse(200, {
          ...FIXTURES.deviceCode,
          device_code: heldFirst ? 'dc_second' : 'dc_first',
        });
      }
      if (JSON.parse(String(init?.body)).code === 'dc_first') {
        heldFirst = true;
        await firstGate;
        return jsonResponse(200, {
          access_token: 'at_first',
          refresh_token: 'rt_first',
          expires_in: 7776000,
        });
      }
      return jsonResponse(200, FIXTURES.tokenSuccess);
    });
    const adapter = createTrakt({
      fetchImpl,
      sleepImpl: async () => {},
      nowImpl: () => 1_700_000_000_000,
    });
    const first = adapter.connect();
    const rejection = expect(first).rejects.toThrow(/superseded/i);
    // Let the first flow reach its token poll before the second connect starts.
    for (let i = 0; i < 20 && !heldFirst; i += 1) await Promise.resolve();
    expect(heldFirst).toBe(true);
    await adapter.connect();
    releaseFirst();
    await rejection;
    expect(store.get('backends:trakt')).toMatchObject({ accessToken: 'at_1' });
  });

  it('rejects a device-code flow that a disconnect invalidated', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let held = false;
    const fetchImpl = vi.fn(async (url: string | URL): Promise<Response> => {
      if (String(url).endsWith('/device/code')) return jsonResponse(200, FIXTURES.deviceCode);
      held = true;
      await gate;
      return jsonResponse(200, FIXTURES.tokenSuccess);
    });
    const adapter = createTrakt({ fetchImpl, sleepImpl: async () => {} });
    const pending = adapter.connect();
    const rejection = expect(pending).rejects.toThrow(/superseded/i);
    for (let i = 0; i < 20 && !held; i += 1) await Promise.resolve();
    expect(held).toBe(true);
    await adapter.disconnect();
    release();
    await rejection;
    expect(store.has('backends:trakt')).toBe(false);
  });
});

describe('Trakt history acknowledgement contract', () => {
  it.each([{}, { added: { movies: 0 } }])(
    'does not acknowledge an ambiguous 2xx body %j',
    async (receipt) => {
      store.set('backends:trakt', { accessToken: 'fixture' });
      const deps = makeDeps([jsonResponse(201, receipt)]);
      await expect(createTrakt(deps).scrobble(event('movie'))).rejects.toThrow(/unconfirmed/i);
    },
  );

  it('acknowledges a confirmed update and rejects an unmatched movie', async () => {
    store.set('backends:trakt', { accessToken: 'fixture' });
    const missing = makeDeps([
      jsonResponse(201, { added: { movies: 0 }, not_found: { movies: [{}] } }),
    ]);
    await expect(createTrakt(missing).scrobble(event('movie'))).rejects.toMatchObject({
      status: 400,
    });
    const updated = makeDeps([jsonResponse(201, { added: { movies: 0 }, updated: { movies: 1 } })]);
    await expect(createTrakt(updated).scrobble(event('movie'))).resolves.toBeUndefined();
  });
});

describe('Trakt account isolation', () => {
  it('does not retry an old 401 with the replacement account', async () => {
    store.set('backends:trakt', { accessToken: 'old', refreshToken: 'old-refresh' });
    const fetchImpl = vi.fn(async () => {
      store.set('backends:trakt', { accessToken: 'new', refreshToken: 'new-refresh' });
      return jsonResponse(401, {});
    });
    await expect(createTrakt({ fetchImpl }).scrobble(event('movie'))).rejects.toMatchObject({
      status: 401,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(store.get('backends:trakt')).toMatchObject({ accessToken: 'new' });
  });

  it('does not clear a replacement account after a delayed 401 without refresh', async () => {
    store.set('backends:trakt', { accessToken: 'old' });
    const fetchImpl = vi.fn(async () => {
      store.set('backends:trakt', { accessToken: 'new' });
      return jsonResponse(401, {});
    });
    await expect(createTrakt({ fetchImpl }).scrobble(event('movie'))).rejects.toMatchObject({
      status: 401,
    });
    expect(store.get('backends:trakt')).toMatchObject({ accessToken: 'new' });
  });
});

describe('Trakt production PKCE authorization', () => {
  it('exchanges a valid S256 callback and never sends a client secret', async () => {
    appConfig.clients.trakt.clientSecret = undefined;
    const deps = makeDeps([jsonResponse(200, FIXTURES.tokenSuccess)]);
    let challenge = '';
    const launch = async ({ url }: { url: string }) => {
      const auth = new URL(url);
      expect(auth.origin).toBe('https://auth.trakt.tv');
      expect(auth.pathname).toBe('/oauth/authorize');
      expect(auth.searchParams.get('code_challenge_method')).toBe('S256');
      challenge = auth.searchParams.get('code_challenge') ?? '';
      return (
        'https://ext-id.chromiumapp.org/?code=fixture-code&state=' + auth.searchParams.get('state')
      );
    };
    await createTrakt({ ...deps, launchWebAuthFlowImpl: launch }).connect();
    expect(deps.calls).toHaveLength(1);
    const request = JSON.parse(String(callAt(deps.calls, 0).init.body));
    expect(request).toMatchObject({
      client_id: 'fixture-trakt',
      code: 'fixture-code',
      grant_type: 'authorization_code',
      redirect_uri: 'https://ext-id.chromiumapp.org/',
    });
    expect(request).not.toHaveProperty('client_secret');
    const { codeChallengeS256 } = await import('../core/pkce');
    expect(await codeChallengeS256(request.code_verifier)).toBe(challenge);
    expect(store.get('backends:trakt')).toMatchObject({ accessToken: 'at_1' });
  });

  it.each(['wrong-origin', 'wrong-state', 'duplicate-code', 'duplicate-state', 'cancelled'])(
    'rejects %s before exchange or token persistence',
    async (mode) => {
      appConfig.clients.trakt.clientSecret = undefined;
      const deps = makeDeps([]);
      const controller = new AbortController();
      const launch = async ({ url }: { url: string }) => {
        const state = new URL(url).searchParams.get('state');
        const origin =
          mode === 'wrong-origin' ? 'https://other.invalid/' : 'https://ext-id.chromiumapp.org/';
        if (mode === 'cancelled') controller.abort();
        return (
          origin +
          '?code=fixture&state=' +
          (mode === 'wrong-state' ? 'wrong' : state) +
          (mode === 'duplicate-code' ? '&code=second' : '') +
          (mode === 'duplicate-state' ? '&state=' + state : '')
        );
      };
      await expect(
        createTrakt({ ...deps, launchWebAuthFlowImpl: launch }).connect(
          undefined,
          controller.signal,
        ),
      ).rejects.toThrow();
      expect(deps.calls).toHaveLength(0);
      expect(store.has('backends:trakt')).toBe(false);
    },
  );

  it('refreshes secretless tokens without a client secret', async () => {
    appConfig.clients.trakt.clientSecret = undefined;
    const deps = makeDeps([jsonResponse(200, FIXTURES.refreshed), jsonResponse(200, [])]);
    store.set('backends:trakt', {
      accessToken: 'expired',
      refreshToken: 'refresh',
      expiresAt: deps.nowImpl() - 1,
    });
    await createTrakt(deps).search('fixture', 'movie');
    expect(JSON.parse(String(callAt(deps.calls, 0).init.body))).toEqual({
      client_id: 'fixture-trakt',
      refresh_token: 'refresh',
      grant_type: 'refresh_token',
    });
  });
});

describe('Trakt now playing lifecycle', () => {
  it('avoids status and catalog IO with stale policy or a different account', async () => {
    const deps = makeDeps([]);
    store.set('backends:trakt', {
      accountId: 'new-account',
      accessToken: 'fixture',
      refreshToken: 'fixture-r',
      expiresAt: 0,
    });
    const adapter = createTrakt(deps);
    for (const authorization of [
      { accountId: 'old-account', stillAllowed: async () => true },
      { accountId: 'new-account', stillAllowed: async () => false },
    ]) {
      await expect(
        adapter.nowPlaying!(event('movie'), 'start', authorization),
      ).rejects.toMatchObject({ name: 'NowPlayingNotSent' });
      await expect(adapter.search('synthetic', 'movie', authorization)).rejects.toMatchObject({
        name: 'NowPlayingNotSent',
      });
    }
    expect(deps.fetchImpl).not.toHaveBeenCalled();
  });

  it('does not refresh or retry a refused status after policy changes in the local stub', async () => {
    let allowed = true;
    const deps = makeDeps([]);
    deps.fetchImpl.mockImplementationOnce(async () => {
      allowed = false;
      return jsonResponse(401, { error: 'fixture' });
    });
    store.set('backends:trakt', {
      accountId: 'reviewed',
      accessToken: 'fixture',
      refreshToken: 'fixture-r',
    });
    const adapter = createTrakt(deps);
    await expect(
      adapter.nowPlaying!(event('movie'), 'start', {
        accountId: 'reviewed',
        stillAllowed: async () => allowed,
      }),
    ).rejects.toThrow('scope changed after an attempted dispatch');
    expect(deps.fetchImpl).toHaveBeenCalledOnce();
    expect(String(deps.fetchImpl.mock.calls[0]?.[0])).toContain('/scrobble/start');
  });

  it('posts start, pause and capped stop for one movie occurrence', async () => {
    store.set('backends:trakt', {
      accessToken: 'at_1',
      refreshToken: 'rt_1',
      expiresAt: Date.now() + 86_400_000,
    });
    const deps = makeDeps([
      jsonResponse(201, { id: 1, action: 'start', progress: 40 }),
      jsonResponse(201, { id: 1, action: 'pause', progress: 40 }),
      jsonResponse(201, { id: 1, action: 'pause', progress: 79 }),
    ]);
    const trakt = createTrakt({ ...deps });
    const e = event('movie');
    e.state.progress = 0.4;
    await trakt.nowPlaying!(e, 'start');
    await trakt.nowPlaying!(e, 'pause');
    e.state.progress = 0.95;
    await trakt.nowPlaying!(e, 'stop');
    expect(deps.calls.map((call) => call.url)).toEqual([
      'https://api.trakt.tv/scrobble/start',
      'https://api.trakt.tv/scrobble/pause',
      'https://api.trakt.tv/scrobble/stop',
    ]);
    for (const call of deps.calls) {
      expect(call.init.method).toBe('POST');
      const headers = call.init.headers as Record<string, string>;
      expect(headers.Authorization).toBe('Bearer at_1');
      expect(headers['trakt-api-version']).toBe('2');
      expect(headers['Content-Type']).toBe('application/json');
    }
    expect(JSON.parse(String(callAt(deps.calls, 0).init.body))).toEqual({
      progress: 40,
      movie: { ids: { imdb: 'tt0000001', tmdb: 200, trakt: 100 } },
    });
    // A stop at 95% is sent at 79% so Trakt treats it as a pause, not history.
    expect(JSON.parse(String(callAt(deps.calls, 2).init.body))).toEqual({
      progress: 79,
      movie: { ids: { imdb: 'tt0000001', tmdb: 200, trakt: 100 } },
    });
  });

  it('posts episode coordinates and caps stop progress', async () => {
    store.set('backends:trakt', { accessToken: 'at_1' });
    const deps = makeDeps([jsonResponse(201, { id: 2, action: 'pause', progress: 79 })]);
    const e = event('show');
    e.state.season = 1;
    e.state.episode = 2;
    e.state.progress = 0.95;
    e.resolved = { ...e.resolved!, ids: { tvdb: 555, trakt: 300 } };
    await createTrakt({ ...deps }).nowPlaying!(e, 'stop');
    expect(callAt(deps.calls, 0).url).toBe('https://api.trakt.tv/scrobble/stop');
    expect(JSON.parse(String(callAt(deps.calls, 0).init.body))).toEqual({
      progress: 79,
      episode: { season: 1, number: 2, ids: { tvdb: 555, trakt: 300 } },
    });
  });

  it('does not send when episode coordinates or provider identity are missing', async () => {
    store.set('backends:trakt', { accessToken: 'at_1' });
    const deps = makeDeps([]);
    const missing = event('show');
    missing.resolved = { ...missing.resolved!, ids: { tvdb: 555, trakt: 300 } };
    await expect(createTrakt({ ...deps }).nowPlaying!(missing, 'start')).rejects.toMatchObject({
      status: 400,
    });
    const noIds = event('movie');
    noIds.resolved = { ...noIds.resolved!, ids: {} };
    await expect(createTrakt({ ...deps }).nowPlaying!(noIds, 'start')).rejects.toMatchObject({
      status: 400,
    });
    expect(deps.calls).toHaveLength(0);
  });
});
