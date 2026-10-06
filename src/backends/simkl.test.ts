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
    createdAt: 1,
    resolved: {
      kind,
      title: 'Some Movie',
      ids: { tmdb: 200, imdb: 'tt0000001', simkl: 42 },
      confidence: 1,
      source: 'cache',
    },
  };
}

beforeEach(() => store.clear());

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
      const deps = makeDeps([jsonResponse(200, { access_token: 'at_1', expires_in: 31536000 })]);
      const simkl = createSimkl({ ...deps });
      await simkl.connect();
      expect(await simkl.isConnected()).toBe(true);
      await simkl.disconnect();
      expect(await simkl.isConnected()).toBe(false);
      expect(store.has('backends:simkl')).toBe(false);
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
      const deps = makeDeps([jsonResponse(200, { ok: true })]);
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
      const deps = makeDeps([jsonResponse(200, { ok: true })]);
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
      const deps = makeDeps([jsonResponse(200, { ok: true })]);
      const simkl = createSimkl({ ...deps });
      store.set('backends:simkl', { accessToken: 'at_1' });
      await simkl.scrobble(event('movie'));
      const url = new URL(callAt(deps.calls, 0).url);
      expect(url.searchParams.get('client_id')).toBe('REPLACE_ME');
      expect(url.searchParams.get('app-name')).toBe('content-scrobbler');
      expect(url.searchParams.get('app-version')).toBe('1.0');
    });

    it('does not call /scrobble/start', async () => {
      const deps = makeDeps([jsonResponse(200, { ok: true })]);
      const simkl = createSimkl({ ...deps });
      store.set('backends:simkl', { accessToken: 'at_1' });
      await simkl.scrobble(event('movie'));
      expect(deps.calls.every((c) => !c.url.includes('/scrobble/start'))).toBe(true);
    });
  });
});
