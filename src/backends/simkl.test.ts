import { beforeEach, describe, expect, it, vi } from 'vitest';
import { appConfig } from '../../app.config';

const { store } = vi.hoisted(() => ({
  store: new Map<string, unknown>(),
}));

vi.mock('wxt/browser', async () => ({
  browser: {
    storage: (await import('../test/fake-storage')).fakeStorage(store),
    identity: {
      getRedirectURL: () => 'https://ext-id.chromiumapp.org/',
    },
  },
}));

import { createSimkl } from './simkl';
import type { ScrobbleEvent } from '../types';

function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

type Call = { url: string; init: RequestInit };

function makeDeps(responses: Array<Response | Error>, redirectUrl?: string) {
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
  const launchWebAuthFlowImpl = vi.fn(
    async (_options: { url: string; interactive: boolean }) =>
      redirectUrl ?? 'https://ext-id.chromiumapp.org/?code=auth_code_1&state=state_1',
  );
  const nowImpl = () => 1_700_000_000_000;
  return { calls, fetchImpl, launchWebAuthFlowImpl, nowImpl, generateState: () => 'state_1' };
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
      capturedAt: 1_700_000_000_000,
    },
    status: 'queued',
    attempts: 0,
    delivered: {},
    createdAt: 1_700_000_000_000,
    resolved: {
      kind,
      title: 'Some Movie',
      ids: { tmdb: 200, imdb: 'tt0000001', simkl: 42 },
      confidence: 1,
      source: 'cache',
    },
  };
}

beforeEach(() => {
  store.clear();
  appConfig.clients.simkl.clientId = 'fixture-simkl';
});

describe('simkl backend', () => {
  it('is not connected until tokens are stored', async () => {
    const simkl = createSimkl({});
    expect(await simkl.isConnected()).toBe(false);
  });

  describe('connect', () => {
    it('surfaces the redirect and stores tokens after PKCE exchange', async () => {
      const deps = makeDeps([jsonResponse(200, { access_token: 'at_1', expires_in: 31536000 })]);
      const simkl = createSimkl({ ...deps });
      await simkl.connect();
      expect(store.has('backends:simkl')).toBe(true);
      expect(deps.launchWebAuthFlowImpl).toHaveBeenCalled();
    });

    it('CS-033: connects and disconnects from the accounts UI', async () => {
      const deps = makeDeps([
        jsonResponse(200, { access_token: 'at_1', expires_in: 604800 }),
        jsonResponse(200, {}),
      ]);
      const simkl = createSimkl({ ...deps });
      await simkl.connect();
      expect(await simkl.isConnected()).toBe(true);
      await simkl.disconnect();
      expect(await simkl.isConnected()).toBe(false);
      expect(store.has('backends:simkl')).toBe(false);
    });

    it('local-only recovery clears the stored token and pending attempt without any transport', async () => {
      const deps = makeDeps([]);
      store.set('backends:simkl', { accessToken: 'synthetic' });
      store.set('simkl:authorization-attempt', 'pending');
      await createSimkl(deps).disconnect({ localOnly: true });
      expect(store.has('backends:simkl')).toBe(false);
      expect(store.has('simkl:authorization-attempt')).toBe(false);
      expect(deps.fetchImpl).not.toHaveBeenCalled();
    });
  });

  describe('search', () => {
    it('returns movie results with id types', async () => {
      const deps = makeDeps([
        jsonResponse(200, [
          { ids: { tmdb: 200, imdb: 'tt0000001', simkl: 42 }, title: 'Some Movie', year: 2020 },
        ]),
      ]);
      const simkl = createSimkl({ ...deps });
      const results = await simkl.search('Some Movie', 'movie');
      expect(results).toHaveLength(1);
      expect(results[0]?.title).toBe('Some Movie');
      expect(results[0]?.ids).toMatchObject({ tmdb: 200 });
    });

    it('returns show results with id types', async () => {
      const deps = makeDeps([
        jsonResponse(200, [{ ids: { tvdb: 555, simkl: 99 }, title: 'Series X', year: 2020 }]),
      ]);
      const simkl = createSimkl({ ...deps });
      const results = await simkl.search('Series X', 'show');
      expect(results).toHaveLength(1);
      expect(results[0]?.ids).toMatchObject({ tvdb: 555 });
    });

    it('does not return anime when searching for movie', async () => {
      const deps = makeDeps([
        jsonResponse(200, [
          { ids: { tmdb: 200, imdb: 'tt0000001', simkl: 42 }, title: 'Some Movie', year: 2020 },
        ]),
      ]);
      const simkl = createSimkl({ ...deps });
      const results = await simkl.search('Something', 'movie');
      expect(results.every((r) => r.kind === 'movie')).toBe(true);
    });
  });

  describe('scrobble', () => {
    it('POSTs /sync/history with movies array', async () => {
      const deps = makeDeps([jsonResponse(200, { added: { movies: 1 } })]);
      const simkl = createSimkl({ ...deps });
      store.set('backends:simkl', { accessToken: 'at_1' });
      await simkl.scrobble(event('movie'));
      expect(deps.calls).toHaveLength(1);
      expect(new URL(callAt(deps.calls, 0).url).pathname).toBe('/sync/history');
      const body = JSON.parse(String(callAt(deps.calls, 0).init.body));
      expect(body.movies).toBeDefined();
      expect(body.movies[0].watched_at).toBe(new Date(1_700_000_000_000).toISOString());
    });

    it('POSTs /sync/history with shows array for episodes', async () => {
      const deps = makeDeps([jsonResponse(200, { added: { episodes: 1 } })]);
      const simkl = createSimkl({ ...deps });
      store.set('backends:simkl', { accessToken: 'at_1' });
      const e = event('show');
      e.state.season = 1;
      e.state.episode = 2;
      await simkl.scrobble(e);
      const body = JSON.parse(String(callAt(deps.calls, 0).init.body));
      expect(body.shows).toBeDefined();
      expect(body.shows[0].seasons[0].episodes[0].number).toBe(2);
    });

    it('sends client_id, app-name, app-version query params on every request', async () => {
      const deps = makeDeps([jsonResponse(200, { added: { movies: 1 } })]);
      const simkl = createSimkl({ ...deps });
      store.set('backends:simkl', { accessToken: 'at_1' });
      await simkl.scrobble(event('movie'));
      const url = new URL(callAt(deps.calls, 0).url);
      expect(url.searchParams.get('client_id')).toBe('fixture-simkl');
      expect(url.searchParams.get('app-name')).toBe('omniscrobbler');
      expect(url.searchParams.get('app-version')).toBe('1.0');
    });

    it('does not call /scrobble/start', async () => {
      const deps = makeDeps([jsonResponse(200, { added: { movies: 1 } })]);
      const simkl = createSimkl({ ...deps });
      store.set('backends:simkl', { accessToken: 'at_1' });
      await simkl.scrobble(event('movie'));
      expect(deps.calls.every((c) => !c.url.includes('/scrobble/start'))).toBe(true);
    });
  });
});

describe('DEF-018 Simkl AUTH V2 contract-shape verification (mocked transport)', () => {
  it('uses the V2 consent page, S256, explicit scopes and form-encoded exchange', async () => {
    const deps = makeDeps(
      [
        jsonResponse(200, {
          access_token: 'simkl_at_fixture',
          refresh_token: 'simkl_rt_fixture',
          expires_in: 604800,
          scope: 'media:read media:write',
        }),
      ],
      'https://ext-id.chromiumapp.org/?code=auth_code_1&state=state_1&iss=https%3A%2F%2Fsimkl.com',
    );
    await createSimkl(deps).connect();
    const authorize = new URL(deps.launchWebAuthFlowImpl.mock.calls[0]![0].url);
    expect(authorize.origin + authorize.pathname).toBe('https://simkl.com/oauth2/authorize');
    expect(authorize.searchParams.get('code_challenge_method')).toBe('S256');
    expect(authorize.searchParams.get('scope')).toBe('media:read media:write');
    const exchange = callAt(deps.calls, 0);
    expect(new URL(exchange.url).origin + new URL(exchange.url).pathname).toBe(
      'https://api.simkl.com/oauth2/token',
    );
    expect(new Headers(exchange.init.headers).get('content-type')).toMatch(
      /^application\/x-www-form-urlencoded/,
    );
    const form = new URLSearchParams(String(exchange.init.body));
    expect(form.get('grant_type')).toBe('authorization_code');
    expect(form.get('redirect_uri')).toBe(authorize.searchParams.get('redirect_uri'));
    expect(form.get('code_verifier')).not.toBe(authorize.searchParams.get('code_challenge'));
    expect(store.get('backends:simkl')).toMatchObject({
      accessToken: 'simkl_at_fixture',
      refreshToken: 'simkl_rt_fixture',
      expiresAt: deps.nowImpl() + 604800000,
    });
  });

  it('rejects an authorization response from a different issuer before token exchange', async () => {
    const deps = makeDeps(
      [jsonResponse(200, { access_token: 'at_wrong_issuer' })],
      'https://ext-id.chromiumapp.org/?code=auth_code_1&state=state_1&iss=https%3A%2F%2Fevil.example',
    );
    await expect(createSimkl(deps).connect()).rejects.toThrow();
    expect(deps.calls).toHaveLength(0);
    expect(store.has('backends:simkl')).toBe(false);
  });

  it('refreshes expired credentials before history and persists the rotated pair', async () => {
    const deps = makeDeps([
      jsonResponse(200, {
        access_token: 'simkl_at_new',
        refresh_token: 'simkl_rt_new',
        expires_in: 604800,
        scope: 'media:read media:write',
      }),
      jsonResponse(200, { added: { movies: 1, episodes: 0 } }),
    ]);
    store.set('backends:simkl', {
      accessToken: 'simkl_at_old',
      refreshToken: 'simkl_rt_old',
      expiresAt: deps.nowImpl() - 1,
    });
    const adapter = createSimkl(deps);
    expect(await adapter.isConnected()).toBe(true);
    await adapter.scrobble(event('movie'));
    expect(deps.calls).toHaveLength(2);
    const refresh = callAt(deps.calls, 0);
    expect(new URL(refresh.url).pathname).toBe('/oauth2/token');
    const form = new URLSearchParams(String(refresh.init.body));
    expect(form.get('grant_type')).toBe('refresh_token');
    expect(form.get('refresh_token')).toBe('simkl_rt_old');
    expect(store.get('backends:simkl')).toMatchObject({
      accessToken: 'simkl_at_new',
      refreshToken: 'simkl_rt_new',
      expiresAt: deps.nowImpl() + 604800000,
    });
    expect(new Headers(callAt(deps.calls, 1).init.headers).get('authorization')).toBe(
      'Bearer simkl_at_new',
    );
  });

  it('revokes a V2 token on explicit disconnect', async () => {
    const deps = makeDeps([jsonResponse(200, {})]);
    store.set('backends:simkl', {
      accessToken: 'simkl_at_fixture',
      refreshToken: 'simkl_rt_fixture',
    });
    await createSimkl(deps).disconnect();
    expect(deps.calls).toHaveLength(1);
    const revoke = callAt(deps.calls, 0);
    expect(new URL(revoke.url).pathname).toBe('/oauth2/revoke');
    expect(revoke.init.method).toBe('POST');
    expect(['simkl_at_fixture', 'simkl_rt_fixture']).toContain(
      new URLSearchParams(String(revoke.init.body)).get('token'),
    );
    expect(store.has('backends:simkl')).toBe(false);
  });

  it('uses q and maps the documented simkl_id search response', async () => {
    const deps = makeDeps([
      jsonResponse(200, [
        { ids: { simkl_id: 42 }, title: 'Fixture', year: 2020, endpoint_type: 'anime' },
      ]),
    ]);
    const results = await createSimkl(deps).search('Fixture', 'anime');
    const call = callAt(deps.calls, 0);
    const url = new URL(call.url);
    expect(url.pathname).toBe('/search/anime');
    expect(url.searchParams.get('q')).toBe('Fixture');
    expect(url.searchParams.has('query')).toBe(false);
    expect(results[0]?.ids.simkl).toBe(42);
  });

  it('does not attach a JSON content type or override browser User-Agent on GET', async () => {
    const deps = makeDeps([jsonResponse(200, [])]);
    await createSimkl(deps).search('Fixture', 'movie');
    const headers = new Headers(callAt(deps.calls, 0).init.headers);
    expect(headers.has('content-type')).toBe(false);
    expect(headers.has('user-agent')).toBe(false);
  });

  it('authenticates history with the stored token and identifies the app', async () => {
    const deps = makeDeps([jsonResponse(200, { added: { movies: 1 } })]);
    store.set('backends:simkl', { accessToken: 'simkl_at_fixture' });
    await createSimkl(deps).scrobble(event('movie'));
    const call = callAt(deps.calls, 0);
    const headers = new Headers(call.init.headers);
    expect(headers.get('authorization')).toBe('Bearer simkl_at_fixture');
    expect(headers.get('simkl-api-key') ?? new URL(call.url).searchParams.get('client_id')).toBe(
      'fixture-simkl',
    );
  });

  it('uses the native anime episode envelope for a MAL identity', async () => {
    const deps = makeDeps([jsonResponse(200, { added: { episodes: 1 } })]);
    store.set('backends:simkl', { accessToken: 'simkl_at_fixture' });
    const e = event('show');
    e.state.kind = 'anime';
    e.state.episode = 4;
    e.resolved = { ...e.resolved!, kind: 'anime', ids: { mal: 25777 } };
    await createSimkl(deps).scrobble(e);
    const body = JSON.parse(String(callAt(deps.calls, 0).init.body));
    expect(body.movies).toBeUndefined();
    expect(body.anime).toMatchObject([{ ids: { mal: 25777 }, episodes: [{ number: 4 }] }]);
  });

  it('uses mapped show coordinates for anime identified by TMDB', async () => {
    const deps = makeDeps([jsonResponse(200, { added: { episodes: 1 } })]);
    store.set('backends:simkl', { accessToken: 'simkl_at_fixture' });
    const e = event('show');
    e.state.kind = 'anime';
    e.state.season = 2;
    e.state.episode = 4;
    e.resolved = { ...e.resolved!, kind: 'anime', ids: { tmdb: 1429 } };
    await createSimkl(deps).scrobble(e);
    const body = JSON.parse(String(callAt(deps.calls, 0).init.body));
    expect(body.movies).toBeUndefined();
    expect(body.shows).toMatchObject([
      {
        ids: { tmdb: 1429 },
        use_tvdb_anime_seasons: true,
        seasons: [{ number: 2, episodes: [{ number: 4 }] }],
      },
    ]);
  });

  it('preserves credentials and Retry-After on a daily quota refusal', async () => {
    const credentials = { accessToken: 'simkl_at_fixture', refreshToken: 'simkl_rt_fixture' };
    store.set('backends:simkl', credentials);
    const deps = makeDeps([
      jsonResponse(429, { error: 'user_limit_exceeded' }, { 'Retry-After': '120' }),
    ]);
    await expect(createSimkl(deps).scrobble(event('movie'))).rejects.toMatchObject({
      status: 429,
      retryAfter: 120,
      authFailed: false,
    });
    expect(store.get('backends:simkl')).toEqual(credentials);
  });

  it('classifies a terminal 401 as an authentication failure', async () => {
    store.set('backends:simkl', { accessToken: 'simkl_at_expired' });
    const deps = makeDeps([jsonResponse(401, { error: 'invalid_token' })]);
    await expect(createSimkl(deps).scrobble(event('movie'))).rejects.toMatchObject({
      status: 401,
      authFailed: true,
    });
  });
});

describe('Simkl connection isolation and rejected-token recovery', () => {
  it('rejects a superseded connect and keeps the newer tokens', async () => {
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
      const code = new URLSearchParams(String(init?.body)).get('code');
      return jsonResponse(200, {
        access_token: code === 'code_second' ? 'at_second' : 'at_first',
        expires_in: 604800,
      });
    });
    const launchWebAuthFlowImpl = vi.fn(async (_options: { url: string; interactive: boolean }) => {
      launches += 1;
      if (launches === 1) {
        firstLaunched();
        await firstGate;
        return 'https://ext-id.chromiumapp.org/?code=code_first&state=state_1';
      }
      return 'https://ext-id.chromiumapp.org/?code=code_second&state=state_1';
    });
    const adapter = createSimkl({
      fetchImpl,
      launchWebAuthFlowImpl,
      nowImpl: () => 1_700_000_000_000,
      generateState: () => 'state_1',
    });
    const first = adapter.connect();
    const firstRejection = expect(first).rejects.toThrow(/superseded/i);
    await launched;
    await adapter.connect();
    releaseFirst();
    await firstRejection;
    expect(store.get('backends:simkl')).toMatchObject({ accessToken: 'at_second' });
    expect(calls.filter((call) => new URL(call.url).pathname === '/oauth2/token')).toHaveLength(1);
  });

  it('rejects a connect that a disconnect invalidated while the flow was open', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let launched!: () => void;
    const started = new Promise<void>((resolve) => {
      launched = resolve;
    });
    const deps = makeDeps([jsonResponse(200, { access_token: 'at_late' })]);
    const adapter = createSimkl({
      ...deps,
      launchWebAuthFlowImpl: async () => {
        launched();
        await gate;
        return 'https://ext-id.chromiumapp.org/?code=auth_code_1&state=state_1';
      },
    });
    const pending = adapter.connect();
    const rejection = expect(pending).rejects.toThrow(/superseded/i);
    await started;
    await adapter.disconnect();
    release();
    await rejection;
    expect(store.has('backends:simkl')).toBe(false);
    expect(deps.calls).toHaveLength(0);
  });

  it.each([
    'https://ext-id.chromiumapp.org/?code=a&code=b&state=state_1',
    'https://ext-id.chromiumapp.org/?code=a&state=state_1&state=state_1',
    'https://ext-id.chromiumapp.org/?error=access_denied&code=a&state=state_1',
  ])('rejects an ambiguous or failed authorization callback %s', async (redirect) => {
    const deps = makeDeps([jsonResponse(200, { access_token: 'at_bad' })], redirect);
    await expect(createSimkl(deps).connect()).rejects.toThrow();
    expect(deps.calls).toHaveLength(0);
    expect(store.has('backends:simkl')).toBe(false);
  });

  it('refreshes once and retries history after a rejected access token', async () => {
    const deps = makeDeps([
      jsonResponse(401, { error: 'invalid_token' }),
      jsonResponse(200, { access_token: 'at_new', refresh_token: 'rt_new', expires_in: 604800 }),
      jsonResponse(201, { added: { movies: 1 } }),
    ]);
    store.set('backends:simkl', {
      accessToken: 'at_old',
      refreshToken: 'rt_old',
      expiresAt: deps.nowImpl() + 1000,
    });
    await createSimkl(deps).scrobble(event('movie'));
    expect(deps.calls).toHaveLength(3);
    const refresh = callAt(deps.calls, 1);
    expect(new URL(refresh.url).pathname).toBe('/oauth2/token');
    expect(new URLSearchParams(String(refresh.init.body)).get('grant_type')).toBe('refresh_token');
    const retry = callAt(deps.calls, 2);
    expect(new URL(retry.url).pathname).toBe('/sync/history');
    expect(new Headers(retry.init.headers).get('authorization')).toBe('Bearer at_new');
    expect(store.get('backends:simkl')).toMatchObject({
      accessToken: 'at_new',
      refreshToken: 'rt_new',
    });
  });

  it('clears credentials after a terminal rejected token without a refresh token', async () => {
    store.set('backends:simkl', { accessToken: 'at_expired' });
    const deps = makeDeps([jsonResponse(401, { error: 'invalid_token' })]);
    await expect(createSimkl(deps).scrobble(event('movie'))).rejects.toMatchObject({
      status: 401,
      authFailed: true,
    });
    expect(store.has('backends:simkl')).toBe(false);
  });

  it('does not erase a newer connection when an older delivery is rejected', async () => {
    store.set('backends:simkl', { accessToken: 'at_old' });
    const fetchImpl = vi.fn(async (): Promise<Response> => {
      store.set('backends:simkl', { accessToken: 'at_new' });
      return jsonResponse(401, { error: 'invalid_token' });
    });
    const adapter = createSimkl({ fetchImpl, nowImpl: () => 1_700_000_000_000 });
    await expect(adapter.scrobble(event('movie'))).rejects.toMatchObject({ status: 401 });
    expect(store.get('backends:simkl')).toEqual({ accessToken: 'at_new' });
  });
});

describe('Simkl token concurrency (contract-shape verification)', () => {
  it('uses a single refresh across separate adapter instances and then the rotated token', async () => {
    const deps = makeDeps([
      jsonResponse(200, {
        access_token: 'at_rotated',
        refresh_token: 'rt_rotated',
        expires_in: 604800,
      }),
      jsonResponse(200, []),
      jsonResponse(200, []),
    ]);
    store.set('backends:simkl', {
      accessToken: 'at_old',
      refreshToken: 'rt_old',
      expiresAt: deps.nowImpl() - 1,
    });
    await Promise.all([
      createSimkl(deps).search('Fixture A', 'movie'),
      createSimkl(deps).search('Fixture B', 'movie'),
    ]);
    expect(
      deps.calls.filter((call) => new URL(call.url).pathname === '/oauth2/token'),
    ).toHaveLength(1);
    expect(
      deps.calls.slice(1).map((call) => new Headers(call.init.headers).get('authorization')),
    ).toEqual(['Bearer at_rotated', 'Bearer at_rotated']);
    expect(store.get('backends:simkl')).toMatchObject({ refreshToken: 'rt_rotated' });
    for (const call of deps.calls) {
      expect(call.init.redirect).toBe('error');
      expect(call.init.credentials).toBe('omit');
      expect(call.init.signal).toBeInstanceOf(AbortSignal);
    }
  });
});

describe('Simkl history acknowledgement contract', () => {
  it.each([{}, { added: { movies: 0 } }])(
    'does not acknowledge an ambiguous 2xx body %j',
    async (receipt) => {
      store.set('backends:simkl', { accessToken: 'fixture' });
      const deps = makeDeps([jsonResponse(201, receipt)]);
      await expect(createSimkl(deps).scrobble(event('movie'))).rejects.toThrow(/unconfirmed/i);
    },
  );

  it('rejects an explicit unmatched movie but accepts a documented no-op', async () => {
    store.set('backends:simkl', { accessToken: 'fixture' });
    const missing = makeDeps([
      jsonResponse(201, {
        added: { movies: 0 },
        not_found: { movies: [{}], shows: [], episodes: [] },
      }),
    ]);
    await expect(createSimkl(missing).scrobble(event('movie'))).rejects.toMatchObject({
      status: 400,
    });
    const noop = makeDeps([
      jsonResponse(201, {
        added: { movies: 0 },
        not_found: { movies: [], shows: [], episodes: [] },
      }),
    ]);
    await expect(createSimkl(noop).scrobble(event('movie'))).resolves.toBeUndefined();
  });
});

describe('Simkl now playing lifecycle', () => {
  it('avoids status and catalog IO with stale policy or a different account', async () => {
    const deps = makeDeps([]);
    store.set('backends:simkl', {
      accountId: 'new-account',
      accessToken: 'fixture',
      refreshToken: 'fixture-r',
      expiresAt: 0,
    });
    const adapter = createSimkl(deps);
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
    store.set('backends:simkl', {
      accountId: 'reviewed',
      accessToken: 'fixture',
      refreshToken: 'fixture-r',
    });
    const adapter = createSimkl(deps);
    await expect(
      adapter.nowPlaying!(event('movie'), 'start', {
        accountId: 'reviewed',
        stillAllowed: async () => allowed,
      }),
    ).rejects.toThrow('scope changed after an attempted dispatch');
    expect(deps.fetchImpl).toHaveBeenCalledOnce();
    expect(String(deps.fetchImpl.mock.calls[0]?.[0])).toContain('/scrobble/start');
  });

  it('posts movie, show and anime now-playing with query params and capped stop', async () => {
    store.set('backends:simkl', {
      accessToken: 'at_1',
      refreshToken: 'rt_1',
      expiresAt: Date.now() + 86_400_000,
    });
    const deps = makeDeps([
      jsonResponse(201, { id: 0, action: 'start', progress: 40 }),
      jsonResponse(201, { id: 1, action: 'pause', progress: 79 }),
      jsonResponse(201, { id: 2, action: 'start', progress: 20 }),
    ]);
    const simkl = createSimkl({ ...deps });
    const movie = event('movie');
    movie.state.progress = 0.4;
    await simkl.nowPlaying!(movie, 'start');
    movie.state.progress = 0.95;
    await simkl.nowPlaying!(movie, 'stop');
    const show = event('show');
    show.state.season = 1;
    show.state.episode = 2;
    show.state.progress = 0.2;
    show.resolved = {
      ...show.resolved!,
      ids: { simkl: 42, tvdb: 555, imdb: 'tt0000001', tmdb: 200 },
    };
    await simkl.nowPlaying!(show, 'start');
    const first = callAt(deps.calls, 0);
    const second = callAt(deps.calls, 1);
    const third = callAt(deps.calls, 2);
    expect(first.url).toContain('/scrobble/start');
    expect(first.url).toContain('client_id=fixture-simkl');
    expect(first.url).toContain('app-name=omniscrobbler');
    expect(first.url).toContain('app-version=1.0');
    expect(second.url).toContain('/scrobble/stop');
    expect(third.url).toContain('/scrobble/start');
    expect(JSON.parse(String(first.init.body))).toEqual({
      progress: 40,
      movie: { ids: { simkl: 42, imdb: 'tt0000001', tmdb: 200 } },
    });
    // A stop at 95% is sent at 79% so Simkl treats it as a pause, not history.
    expect(JSON.parse(String(second.init.body))).toEqual({
      progress: 79,
      movie: { ids: { simkl: 42, imdb: 'tt0000001', tmdb: 200 } },
    });
    expect(JSON.parse(String(third.init.body))).toEqual({
      progress: 20,
      show: { ids: { simkl: 42, tvdb: 555, imdb: 'tt0000001', tmdb: 200 } },
      episode: { season: 1, number: 2 },
    });
    expect((first.init.headers as Record<string, string>).Authorization).toBe('Bearer at_1');
    expect((first.init.headers as Record<string, string>)['Content-Type']).toBe('application/json');
  });

  it('sends anime under the anime key with episode season and number', async () => {
    store.set('backends:simkl', { accessToken: 'at_1' });
    const deps = makeDeps([jsonResponse(201, { id: 3, action: 'start', progress: 25 })]);
    const anime = event('show');
    anime.state.kind = 'anime';
    anime.state.season = 2;
    anime.state.episode = 5;
    anime.state.progress = 0.25;
    anime.resolved = {
      ...anime.resolved!,
      kind: 'anime',
      ids: { simkl: 42, mal: '7', anilist: 8, tvdb: 555 },
    };
    await createSimkl({ ...deps }).nowPlaying!(anime, 'start');
    expect(JSON.parse(String(callAt(deps.calls, 0).init.body))).toEqual({
      progress: 25,
      anime: { ids: { simkl: 42, mal: '7', anilist: 8, tvdb: 555 } },
      episode: { season: 2, number: 5 },
    });
  });

  it('does not send when episode coordinates or provider identity are missing', async () => {
    store.set('backends:simkl', { accessToken: 'at_1' });
    const deps = makeDeps([]);
    const missing = event('show');
    missing.resolved = { ...missing.resolved!, ids: { simkl: 42 } };
    await expect(createSimkl({ ...deps }).nowPlaying!(missing, 'start')).rejects.toMatchObject({
      status: 400,
    });
    const unknown = event('show');
    unknown.state.kind = 'manga';
    unknown.state.season = 1;
    unknown.state.episode = 1;
    await expect(createSimkl({ ...deps }).nowPlaying!(unknown, 'start')).rejects.toMatchObject({
      status: 400,
    });
    expect(deps.calls).toHaveLength(0);
  });
});
