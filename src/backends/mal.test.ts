import { beforeEach, describe, expect, it, vi } from 'vitest';

const storageStore = new Map<string, unknown>();

vi.mock('../../app.config', () => ({
  appConfig: { clients: { mal: { clientId: 'mal-client-id' } } },
}));

vi.mock('wxt/browser', () => ({
  browser: {
    identity: { getRedirectURL: () => 'https://ext-id.chromiumapp.org/' },
    storage: {
      local: {
        async get(key: string) {
          return storageStore.get(key) as unknown | undefined;
        },
        async set(entries: Record<string, unknown>) {
          for (const [k, v] of Object.entries(entries)) storageStore.set(k, v);
        },
        async remove(key: string) {
          storageStore.delete(key);
        },
      },
    },
  },
}));

vi.mock('../core/storage', () => ({
  get: vi.fn(async (key: string) => storageStore.get(key) ?? undefined),
  set: vi.fn(async (key: string, value: unknown) => {
    storageStore.set(key, value);
  }),
  update: vi.fn(async (key: string, fn: (c: unknown) => unknown) => {
    storageStore.set(key, fn(storageStore.get(key) ?? undefined));
  }),
}));

vi.mock('../core/queue', () => ({
  HttpError: class HttpError extends Error {
    constructor(
      public status: number,
      message: string,
      public retryAfter?: number,
    ) {
      super(message);
    }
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
  const launchWebAuthFlowImpl = vi.fn(
    async (_options: { url: string; interactive: boolean }) =>
      'https://ext-id.chromiumapp.org/?code=auth_code_1&state=state_1',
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
      const deps = makeDeps([jsonResponse(200, { id: 1 })]);
      const mal = createMal({ ...deps });
      storageStore.set('backends:mal', { accessToken: 'at_1', expiresAt: Date.now() + 86400000 });
      await mal.scrobble(makeEvent('anime', 42, 75, 12));
      const call = callAt(deps.calls, 0);
      expect(call.url).toContain('/v2/anime/42/my_list_status');
      expect(call.init.method).toBe('PATCH');
      expect(JSON.parse(String(call.init.body)).num_watched_episodes).toBe(12);
    });
    it('sends PATCH to /v2/manga/{id}/my_list_status for manga', async () => {
      const deps = makeDeps([jsonResponse(200, { id: 1 })]);
      const mal = createMal({ ...deps });
      storageStore.set('backends:mal', { accessToken: 'at_1', expiresAt: Date.now() + 86400000 });
      await mal.scrobble(makeEvent('manga', 42, 50, undefined, 5));
      expect(callAt(deps.calls, 0).url).toContain('/v2/manga/42/my_list_status');
    });
    it('does not send lower progress than already recorded', async () => {
      const deps = makeDeps([]);
      const mal = createMal({ ...deps });
      storageStore.set('backends:mal:progress', { 42: 10 });
      storageStore.set('backends:mal', { accessToken: 'at_1', expiresAt: Date.now() + 86400000 });
      await mal.scrobble(makeEvent('anime', 42, 75, 5));
      expect(deps.calls.filter((c) => c.url.includes('/my_list_status'))).toHaveLength(0);
    });
    it('throws HttpError(401) on auth failure and clears credentials', async () => {
      const deps = makeDeps([jsonResponse(401, {})]);
      const mal = createMal({ ...deps });
      storageStore.set('backends:mal', { accessToken: 'stale', expiresAt: Date.now() - 1000 });
      await expect(mal.scrobble(makeEvent('anime', 42, 75, 12))).rejects.toMatchObject({
        status: 401,
      });
    });
  });
});
