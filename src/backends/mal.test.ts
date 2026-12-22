import { beforeEach, describe, expect, it, vi } from 'vitest';

const { storageStore } = vi.hoisted(() => ({ storageStore: new Map<string, unknown>() }));

vi.mock('../../app.config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../app.config')>()),
  appConfig: { clients: { mal: { clientId: 'mal-client-id' } } },
}));

vi.mock('wxt/browser', async () => ({
  browser: {
    identity: { getRedirectURL: () => 'https://ext-id.chromiumapp.org/' },
    storage: (await import('../test/fake-storage')).fakeStorage(storageStore),
  },
}));

import { createMal } from './mal';
import type { ScrobbleEvent } from '../types';

function makeEvent(
  kind: 'anime' | 'manga',
  mediaId: number,
  progress: number,
  episode?: number,
  chapter?: number,
): ScrobbleEvent {
  return {
    id: `evt-${kind}-${mediaId}`,
    state: {
      connectorId: 'generic',
      kind,
      url: 'https://example.com',
      rawTitle: 'Test',
      progress,
      paused: false,
      capturedAt: Date.now(),
      ...(episode !== undefined ? { episode } : {}),
      ...(chapter !== undefined ? { chapter } : {}),
    },
    status: 'queued',
    attempts: 0,
    delivered: {},
    createdAt: Date.now(),
    resolved: {
      kind,
      title: 'Test Title',
      ids: { mal: mediaId },
      confidence: 1,
      source: 'cache' as const,
    },
  };
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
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
  return {
    calls,
    fetchImpl,
    launchWebAuthFlowImpl,
    nowImpl: () => 1_700_000_000_000,
  };
}

/** The nth recorded call. A missing one is a test bug, so it throws instead of reading undefined. */
function callAt(calls: Call[], index: number): Call {
  const call = calls[index];
  if (!call) throw new Error(`expected a recorded call at index ${index}`);
  return call;
}

/** The URL the auth flow was asked to open. Missing means the flow never launched. */
function launchedUrl(launch: { mock: { calls: Array<Array<{ url: string }>> } }): string {
  const first = launch.mock.calls[0]?.[0];
  if (!first) throw new Error('expected launchWebAuthFlow to have been called');
  return first.url;
}

beforeEach(() => {
  storageStore.clear();
});

describe('mal backend', () => {
  it('creates a backend with correct keys', () => {
    const mal = createMal({});
    expect(mal.id).toBe('mal');
    expect(mal.supports).toContain('anime');
    expect(mal.supports).toContain('manga');
  });
  it('is not connected until tokens are stored', async () => {
    const mal = createMal({});
    expect(await mal.isConnected()).toBe(false);
  });

  describe('connect', () => {
    it('uses plain PKCE (code_challenge_method=plain, code_challenge=code_verifier)', async () => {
      const deps = makeDeps([jsonResponse(200, { access_token: 'at_1', expires_in: 31536000 })]);
      const mal = createMal({ ...deps, generateState: () => 'state_1' });
      await mal.connect();
      const authUrl = launchedUrl(deps.launchWebAuthFlowImpl);
      expect(authUrl).toContain('code_challenge_method=plain');
      expect(new URL(authUrl).searchParams.get('code_challenge')?.length).toBeGreaterThanOrEqual(
        43,
      );
    });
    it('stores tokens after PKCE exchange', async () => {
      const deps = makeDeps([jsonResponse(200, { access_token: 'at_1', expires_in: 31536000 })]);
      const mal = createMal({ ...deps, generateState: () => 'state_1' });
      await mal.connect();
      expect(storageStore.has('backends:mal')).toBe(true);
    });
  });

  describe('scrobble', () => {
    it('sends PATCH to /v2/anime/{id}/my_list_status for anime', async () => {
      const deps = makeDeps([
        jsonResponse(200, { my_list_status: { num_episodes_watched: 2 } }),
        jsonResponse(200, { num_episodes_watched: 12 }),
      ]);
      const mal = createMal({ ...deps });
      storageStore.set('backends:mal', { accessToken: 'at_1', expiresAt: Date.now() + 86400000 });
      await mal.scrobble(makeEvent('anime', 42, 0.75, 12));
      const call = callAt(deps.calls, 1);
      expect(call.url).toContain('/v2/anime/42/my_list_status');
      expect(call.init.method).toBe('PATCH');
      expect(new URLSearchParams(String(call.init.body)).get('num_watched_episodes')).toBe('12');
    });
    it('sends PATCH to /v2/manga/{id}/my_list_status for manga', async () => {
      const deps = makeDeps([
        jsonResponse(200, { my_list_status: { num_chapters_read: 2 } }),
        jsonResponse(200, { num_chapters_read: 5 }),
      ]);
      const mal = createMal({ ...deps });
      storageStore.set('backends:mal', { accessToken: 'at_1', expiresAt: Date.now() + 86400000 });
      await mal.scrobble(makeEvent('manga', 42, 0.5, undefined, 5));
      expect(callAt(deps.calls, 1).url).toContain('/v2/manga/42/my_list_status');
    });
    it('does not send lower progress than already recorded', async () => {
      const deps = makeDeps([jsonResponse(200, { my_list_status: { num_episodes_watched: 10 } })]);
      const mal = createMal({ ...deps });
      storageStore.set('backends:mal', { accessToken: 'at_1', expiresAt: Date.now() + 86400000 });
      await mal.scrobble(makeEvent('anime', 42, 75, 5));
      expect(deps.calls.filter((c) => c.url.includes('/my_list_status'))).toHaveLength(0);
    });
    it('throws HttpError(401) on auth failure for queue classification', async () => {
      const deps = makeDeps([jsonResponse(401, {})]);
      const mal = createMal({ ...deps });
      storageStore.set('backends:mal', { accessToken: 'stale', expiresAt: Date.now() - 1000 });
      await expect(mal.scrobble(makeEvent('anime', 42, 75, 12))).rejects.toMatchObject({
        status: 401,
      });
    });
  });
});

describe('DEF-019 MAL v2 contract-shape verification (mocked transport; corroborated docs)', () => {
  it('uses the v1 OAuth host and form exchange with plain PKCE', async () => {
    const deps = makeDeps([
      jsonResponse(200, { access_token: 'at_new', refresh_token: 'rt_new', expires_in: 3600 }),
    ]);
    await createMal({ ...deps, generateState: () => 'state_1' }).connect();
    const authorize = new URL(launchedUrl(deps.launchWebAuthFlowImpl));
    expect(authorize.origin + authorize.pathname).toBe(
      'https://myanimelist.net/v1/oauth2/authorize',
    );
    expect(authorize.searchParams.get('code_challenge_method')).toBe('plain');
    const exchange = callAt(deps.calls, 0);
    expect(exchange.url).toBe('https://myanimelist.net/v1/oauth2/token');
    expect(new Headers(exchange.init.headers).get('content-type')).toMatch(
      /^application\/x-www-form-urlencoded/,
    );
    expect(new URLSearchParams(String(exchange.init.body)).get('code_verifier')).toBe(
      authorize.searchParams.get('code_challenge'),
    );
  });

  it('parses search data nodes with alternate titles and premiere year', async () => {
    storageStore.set('backends:mal', { accessToken: 'at_fixture' });
    const deps = makeDeps([
      jsonResponse(200, {
        data: [
          {
            node: {
              id: 42,
              title: 'Fixture',
              alternative_titles: { en: 'Fixture English', synonyms: ['Fixture Alias'] },
              start_date: '2020-04-01',
              num_episodes: 24,
            },
          },
        ],
      }),
    ]);
    // Assert a normal result rather than letting a missing node produce a fixture TypeError.
    const results = await createMal(deps)
      .search('Fixture', 'anime')
      .catch(() => []);
    const url = new URL(callAt(deps.calls, 0).url);
    expect(url.origin + url.pathname).toBe('https://api.myanimelist.net/v2/anime');
    expect(url.searchParams.get('q')).toBe('Fixture');
    expect(results).toMatchObject([{ title: 'Fixture', year: 2020, ids: { mal: 42 } }]);
    expect(results[0]?.synonyms).toEqual(expect.arrayContaining(['Fixture Alias']));
  });

  it('retains connection and refreshes before a request using form encoding', async () => {
    const deps = makeDeps([
      jsonResponse(200, { access_token: 'at_new', refresh_token: 'rt_new', expires_in: 3600 }),
      jsonResponse(200, { data: [] }),
    ]);
    storageStore.set('backends:mal', {
      accessToken: 'at_old',
      refreshToken: 'rt_old',
      expiresAt: deps.nowImpl() - 1,
    });
    const adapter = createMal(deps);
    expect(await adapter.isConnected()).toBe(true);
    await adapter.search('Fixture', 'anime');
    expect(deps.calls).toHaveLength(2);
    const refresh = callAt(deps.calls, 0);
    expect(refresh.url).toBe('https://myanimelist.net/v1/oauth2/token');
    expect(new Headers(refresh.init.headers).get('content-type')).toMatch(
      /^application\/x-www-form-urlencoded/,
    );
    expect(new URLSearchParams(String(refresh.init.body)).get('refresh_token')).toBe('rt_old');
    expect(new Headers(callAt(deps.calls, 1).init.headers).get('authorization')).toBe(
      'Bearer at_new',
    );
    expect(storageStore.get('backends:mal')).toMatchObject({
      accessToken: 'at_new',
      refreshToken: 'rt_new',
      expiresAt: deps.nowImpl() + 3600000,
    });
  });

  it.each(['anime', 'manga'] as const)(
    'reads remote %s progress before a form-encoded update',
    async (kind) => {
      storageStore.set('backends:mal', { accessToken: 'at_fixture' });
      const deps = makeDeps([
        jsonResponse(200, { my_list_status: { num_episodes_watched: 2, num_chapters_read: 2 } }),
        jsonResponse(200, { num_episodes_watched: 12, num_chapters_read: 12 }),
      ]);
      await createMal(deps).scrobble(makeEvent(kind, 42, 0.9, 12, 12));
      expect(deps.calls).toHaveLength(2);
      const read = callAt(deps.calls, 0);
      expect(new URL(read.url).origin + new URL(read.url).pathname).toBe(
        'https://api.myanimelist.net/v2/' + kind + '/42',
      );
      expect(new URL(read.url).searchParams.get('fields')?.split(',')).toContain('my_list_status');
      expect(read.init.method ?? 'GET').toBe('GET');
      const write = callAt(deps.calls, 1);
      expect(write.url).toBe('https://api.myanimelist.net/v2/' + kind + '/42/my_list_status');
      expect(write.init.method).toBe('PATCH');
      expect(new Headers(write.init.headers).get('content-type')).toMatch(
        /^application\/x-www-form-urlencoded/,
      );
      expect(
        new URLSearchParams(String(write.init.body)).get(
          kind === 'anime' ? 'num_watched_episodes' : 'num_chapters_read',
        ),
      ).toBe('12');
    },
  );

  it.each(['anime', 'manga'] as const)(
    'never regresses remote %s progress 12 to 3',
    async (kind) => {
      storageStore.set('backends:mal', { accessToken: 'at_fixture' });
      const deps = makeDeps([
        jsonResponse(200, { my_list_status: { num_episodes_watched: 12, num_chapters_read: 12 } }),
      ]);
      await createMal(deps).scrobble(makeEvent(kind, 42, 0.9, 3, 3));
      expect(deps.calls).toHaveLength(1);
      expect(callAt(deps.calls, 0).init.method ?? 'GET').toBe('GET');
      expect(deps.calls.some((call) => call.init.method === 'PATCH')).toBe(false);
    },
  );

  it.each(['anime', 'manga'] as const)('never fabricates missing %s numbering', async (kind) => {
    storageStore.set('backends:mal', { accessToken: 'at_fixture' });
    const deps = makeDeps([jsonResponse(200, {})]);
    await createMal(deps)
      .scrobble(makeEvent(kind, 42, 0.9))
      .catch((error: unknown) => expect(error).toMatchObject({ status: 400 }));
    expect(deps.calls.some((call) => call.init.method === 'PATCH')).toBe(false);
  });

  it('preserves tokens and exposes Retry-After on a refused high-water read or update', async () => {
    const credentials = { accessToken: 'at_fixture', refreshToken: 'rt_fixture' };
    storageStore.set('backends:mal', credentials);
    const deps = makeDeps([new Response('{}', { status: 429, headers: { 'Retry-After': '120' } })]);
    await expect(createMal(deps).scrobble(makeEvent('anime', 42, 0.9, 12))).rejects.toMatchObject({
      status: 429,
      retryAfter: 120,
    });
    expect(storageStore.get('backends:mal')).toEqual(credentials);
  });
});

describe('MAL timeout classification (provisional mocked contract)', () => {
  it('distinguishes a high-water read failure from an interrupted PATCH', async () => {
    storageStore.set('backends:mal', { accessToken: 'at_fixture' });
    const readFailure = makeDeps([new DOMException('fixture timeout', 'AbortError')]);
    await expect(
      createMal(readFailure).scrobble(makeEvent('anime', 42, 0.9, 12)),
    ).rejects.toMatchObject({
      name: 'BeforeMediaMutationError',
    });
    expect(readFailure.calls).toHaveLength(1);
    const writeFailure = makeDeps([
      jsonResponse(200, { my_list_status: { num_episodes_watched: 2 } }),
      new DOMException('fixture timeout', 'AbortError'),
    ]);
    await expect(
      createMal(writeFailure).scrobble(makeEvent('anime', 42, 0.9, 12)),
    ).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(writeFailure.calls).toHaveLength(2);
    expect(storageStore.get('backends:mal')).toEqual({ accessToken: 'at_fixture' });
  });
});

describe('MAL high-water and receipt boundaries (provisional contract)', () => {
  it('does not mistake a malformed high-water response for an empty list entry', async () => {
    storageStore.set('backends:mal', { accessToken: 'fixture' });
    const deps = makeDeps([jsonResponse(200, {})]);
    await expect(createMal(deps).scrobble(makeEvent('anime', 42, 0.9, 12))).rejects.toMatchObject({
      name: 'BeforeMediaMutationError',
    });
    expect(deps.calls).toHaveLength(1);
  });

  it('does not acknowledge an empty successful PATCH response', async () => {
    storageStore.set('backends:mal', { accessToken: 'fixture' });
    const deps = makeDeps([
      jsonResponse(200, { id: 42, my_list_status: null }),
      jsonResponse(200, {}),
    ]);
    await expect(createMal(deps).scrobble(makeEvent('anime', 42, 0.9, 12))).rejects.toThrow(
      /unconfirmed/i,
    );
    expect(deps.calls).toHaveLength(2);
  });
});

describe('MAL rejected-token recovery', () => {
  it('refreshes once and retries when the read is rejected with 401', async () => {
    storageStore.set('backends:mal', {
      accessToken: 'stale',
      refreshToken: 'rt_old',
      expiresAt: 1_700_000_000_000 + 86_400_000,
    });
    const deps = makeDeps([
      jsonResponse(401, {}),
      jsonResponse(200, { access_token: 'at_new', refresh_token: 'rt_new', expires_in: 3600 }),
      jsonResponse(200, { id: 42, my_list_status: { num_episodes_watched: 2 } }),
      jsonResponse(200, { num_episodes_watched: 12 }),
    ]);
    await createMal(deps).scrobble(makeEvent('anime', 42, 0.9, 12));
    expect(deps.calls.map((call) => new URL(call.url).pathname)).toEqual([
      '/v2/anime/42',
      '/v1/oauth2/token',
      '/v2/anime/42',
      '/v2/anime/42/my_list_status',
    ]);
    expect(new Headers(callAt(deps.calls, 2).init.headers).get('authorization')).toBe(
      'Bearer at_new',
    );
    expect(storageStore.get('backends:mal')).toMatchObject({
      accessToken: 'at_new',
      refreshToken: 'rt_new',
    });
  });

  it('refreshes once and retries a rejected write', async () => {
    storageStore.set('backends:mal', {
      accessToken: 'stale',
      refreshToken: 'rt_old',
      expiresAt: 1_700_000_000_000 + 86_400_000,
    });
    const deps = makeDeps([
      jsonResponse(200, { id: 42, my_list_status: { num_episodes_watched: 2 } }),
      jsonResponse(401, {}),
      jsonResponse(200, { access_token: 'at_new', refresh_token: 'rt_new', expires_in: 3600 }),
      jsonResponse(200, { num_episodes_watched: 12 }),
    ]);
    await createMal(deps).scrobble(makeEvent('anime', 42, 0.9, 12));
    expect(deps.calls).toHaveLength(4);
    expect(callAt(deps.calls, 2).url).toBe('https://myanimelist.net/v1/oauth2/token');
    expect(new Headers(callAt(deps.calls, 3).init.headers).get('authorization')).toBe(
      'Bearer at_new',
    );
  });

  it('clears a rejected token without a refresh token and does not retry', async () => {
    storageStore.set('backends:mal', { accessToken: 'stale' });
    const deps = makeDeps([jsonResponse(401, {})]);
    await expect(createMal(deps).scrobble(makeEvent('anime', 42, 0.9, 12))).rejects.toMatchObject({
      status: 401,
    });
    expect(deps.calls).toHaveLength(1);
    expect(storageStore.has('backends:mal')).toBe(false);
  });

  it('keeps a newer token when a late 401 belongs to the replaced one', async () => {
    storageStore.set('backends:mal', { accessToken: 'stale', refreshToken: 'rt_old' });
    const calls: Call[] = [];
    let step = 0;
    const fetchImpl = vi.fn(async (url: string | URL, init?: RequestInit): Promise<Response> => {
      calls.push({ url: String(url), init: init ?? {} });
      step += 1;
      if (step === 1) return jsonResponse(401, {});
      if (step === 2)
        return jsonResponse(200, {
          access_token: 'at_new',
          refresh_token: 'rt_new',
          expires_in: 3600,
        });
      storageStore.set('backends:mal', { accessToken: 'newer', refreshToken: 'rt_newer' });
      return jsonResponse(401, {});
    });
    await expect(
      createMal({ ...makeDeps([]), fetchImpl }).scrobble(makeEvent('anime', 42, 0.9, 12)),
    ).rejects.toMatchObject({ status: 401 });
    expect(calls).toHaveLength(3);
    expect(storageStore.get('backends:mal')).toEqual({
      accessToken: 'newer',
      refreshToken: 'rt_newer',
    });
  });
});

describe('MAL connection isolation', () => {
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
        expires_in: 31536000,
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
    const adapter = createMal({
      fetchImpl,
      launchWebAuthFlowImpl,
      nowImpl: () => 1_700_000_000_000,
      generateState: () => 'state_1',
    });
    const first = adapter.connect();
    const rejection = expect(first).rejects.toThrow(/superseded/i);
    await launched;
    await adapter.connect();
    releaseFirst();
    await rejection;
    expect(storageStore.get('backends:mal')).toMatchObject({ accessToken: 'at_second' });
    expect(
      calls.filter((call) => call.url === 'https://myanimelist.net/v1/oauth2/token'),
    ).toHaveLength(1);
  });

  it('rejects a connect that a disconnect invalidated', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let launched!: () => void;
    const started = new Promise<void>((resolve) => {
      launched = resolve;
    });
    const deps = makeDeps([jsonResponse(200, { access_token: 'at_late', expires_in: 31536000 })]);
    const adapter = createMal({
      ...deps,
      generateState: () => 'state_1',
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
    expect(deps.calls).toHaveLength(0);
    expect(storageStore.has('backends:mal')).toBe(false);
  });

  it.each([
    'https://ext-id.chromiumapp.org/?code=a&code=b&state=state_1',
    'https://ext-id.chromiumapp.org/?code=a&state=state_1&state=state_1',
    'https://ext-id.chromiumapp.org/?error=access_denied&code=a&state=state_1',
  ])('rejects an ambiguous or failed authorization callback %s', async (redirect) => {
    const deps = makeDeps([jsonResponse(200, { access_token: 'at_bad' })], redirect);
    await expect(
      createMal({ ...deps, generateState: () => 'state_1' }).connect(),
    ).rejects.toThrow();
    expect(deps.calls).toHaveLength(0);
    expect(storageStore.has('backends:mal')).toBe(false);
  });
});
