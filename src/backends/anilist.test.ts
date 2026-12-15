import { beforeEach, describe, expect, it, vi } from 'vitest';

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

import { appConfig } from '../../app.config';
import { drain } from '../core/queue';
import { createAnilist } from './anilist';
import { registry } from './index';
import type { ScrobbleEvent } from '../types';

const FIXTURES = {
  searchAnime: {
    data: {
      Page: {
        media: [
          {
            id: 21,
            title: { romaji: 'One Piece', english: 'One Piece' },
            synonyms: ['OP'],
            seasonYear: 1999,
            episodes: 1000,
            chapters: null,
          },
        ],
      },
    },
  },
  saveEntry: { data: { SaveMediaListEntry: { id: 987, mediaId: 21, progress: 12 } } },
};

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
  const launchWebAuthFlow = vi.fn(
    async (_options: { url: string; interactive: boolean }) =>
      redirectUrl ?? 'https://ext-id.chromiumapp.org/#access_token=tok_1&expires_in=31536000',
  );
  const nowImpl = () => 1_700_000_000_000;
  return { calls, fetchImpl, launchWebAuthFlowImpl: launchWebAuthFlow, nowImpl };
}

/** The nth recorded call. A missing one is a test bug, so it throws instead of reading undefined. */
function callAt(calls: Call[], index: number): Call {
  const call = calls[index];
  if (!call) throw new Error(`expected a recorded call at index ${index}`);
  return call;
}

/** The options the auth flow was asked to open. Missing means the flow never launched. */
function launchedOptions(launch: {
  mock: { calls: Array<Array<{ url: string; interactive: boolean }>> };
}): { url: string; interactive: boolean } {
  const first = launch.mock.calls[0]?.[0];
  if (!first) throw new Error('expected launchWebAuthFlow to have been called');
  return first;
}

function event(mediaId: number, progress: number): ScrobbleEvent {
  return {
    id: `evt-${mediaId}-${progress}`,
    state: {
      connectorId: 'generic-video',
      kind: 'anime',
      url: 'https://example.com',
      rawTitle: 'whatever',
      progress: 1,
      paused: false,
      capturedAt: 1,
      episode: progress,
    },
    status: 'queued',
    attempts: 0,
    delivered: {},
    createdAt: 1,
    resolved: {
      kind: 'anime',
      title: 'One Piece',
      ids: { anilist: mediaId },
      confidence: 1,
      source: 'cache',
    },
  };
}

function mangaEvent(mediaId: number, chapter: number): ScrobbleEvent {
  return {
    id: `evt-manga-${mediaId}-${chapter}`,
    state: {
      connectorId: 'generic-reading',
      kind: 'manga',
      url: 'https://example.com/chapter/' + chapter,
      rawTitle: 'Manga Title Chapter ' + chapter,
      progress: 1,
      paused: false,
      capturedAt: 1,
      chapter: chapter,
    },
    status: 'queued',
    attempts: 0,
    delivered: {},
    createdAt: 1,
    resolved: {
      kind: 'manga',
      title: 'Manga Title',
      ids: { anilist: mediaId },
      confidence: 1,
      source: 'cache',
    },
  };
}

beforeEach(() => {
  store.clear();
  appConfig.clients.anilist.clientId = 'fixture-anilist';
});

describe('connect', () => {
  it('reads the token straight from the redirect fragment and computes expiry', async () => {
    const deps = makeDeps(
      [],
      'https://ext-id.chromiumapp.org/#access_token=tok_abc&expires_in=31536000',
    );
    const anilist = createAnilist({ ...deps });
    await anilist.connect();
    expect(deps.launchWebAuthFlowImpl).toHaveBeenCalledTimes(1);
    const authorizeUrl = new URL(launchedOptions(deps.launchWebAuthFlowImpl).url);
    expect(Object.fromEntries(authorizeUrl.searchParams)).toEqual({
      client_id: 'fixture-anilist',
      response_type: 'token',
      redirect_uri: 'https://ext-id.chromiumapp.org/',
    });
    expect(store.get('backends:anilist')).toMatchObject({
      accountId: expect.any(String),
      accessToken: 'tok_abc',
      expiresAt: deps.nowImpl() + 31536000 * 1000,
    });
    await expect(anilist.isConnected()).resolves.toBe(true);
    // No code exchange, no refresh endpoint: the auth flow was the only call.
    expect(deps.calls).toHaveLength(0);
  });

  it('reports not connected without stored tokens', async () => {
    const anilist = createAnilist({ ...makeDeps([]) });
    await expect(anilist.isConnected()).resolves.toBe(false);
  });

  it('rejects an empty stored credential before delivery', async () => {
    store.set('backends:anilist', { accessToken: ' ' });
    const deps = makeDeps([]);
    const adapter = createAnilist(deps);
    await expect(adapter.isConnected()).resolves.toBe(false);
    await expect(adapter.scrobble(event(21, 12))).rejects.toMatchObject({ status: 401 });
    expect(deps.calls).toHaveLength(0);
  });
});

describe('search', () => {
  it('queries Page(media) with the right type and maps titles/ids', async () => {
    const deps = makeDeps([jsonResponse(200, FIXTURES.searchAnime)]);
    const anilist = createAnilist({ ...deps });
    const results = await anilist.search('one piece', 'anime');
    expect(results[0]).toMatchObject({
      kind: 'anime',
      title: 'One Piece',
      year: 1999,
      ids: { anilist: 21 },
    });
    const call = callAt(deps.calls, 0);
    expect(call.url).toBe('https://graphql.anilist.co');
    const body = JSON.parse(String(call.init.body));
    expect(body.query).toContain('Page(perPage: 10)');
    expect(body.query).toMatch(/title\s*\{\s*romaji\s+english\s*\}\s*synonyms/);
    expect(body.variables).toMatchObject({ search: 'one piece', type: 'ANIME' });
  });

  it('maps manga searches to type MANGA and carries chapter counts', async () => {
    const deps = makeDeps([
      jsonResponse(200, {
        data: {
          Page: {
            media: [
              {
                id: 300,
                title: { romaji: 'Some Manga', english: null },
                synonyms: [],
                seasonYear: null,
                episodes: null,
                chapters: 120,
              },
            ],
          },
        },
      }),
    ]);
    const anilist = createAnilist({ ...deps });
    const results = await anilist.search('some manga', 'manga');
    const body = JSON.parse(String(callAt(deps.calls, 0).init.body));
    expect(body.variables.type).toBe('MANGA');
    expect(results[0]?.kind).toBe('manga');
  });
});

describe('scrobble', () => {
  async function connected(deps: ReturnType<typeof makeDeps>) {
    store.set('backends:anilist', { accessToken: 'tok_1' });
    return createAnilist({ ...deps });
  }

  it('sends SaveMediaListEntry with mediaId and progress', async () => {
    const deps = makeDeps([
      jsonResponse(200, { data: { Media: { mediaListEntry: null } } }),
      jsonResponse(200, FIXTURES.saveEntry),
    ]);
    const anilist = await connected(deps);
    await anilist.scrobble(event(21, 12));
    expect(deps.calls).toHaveLength(2);
    const body = JSON.parse(String(callAt(deps.calls, 1).init.body));
    expect(body.query).toMatch(/\{\s*id\s+mediaId\s+progress\s*\}/);
    const destination = registry.find((backend) => backend.id === 'anilist');
    const mutation = callAt(deps.calls, 1);
    expect(
      destination?.requestPolicy?.(
        new URL('https://graphql.anilist.co/'),
        new URL(mutation.url),
        mutation.init,
      ),
    ).toBe('mutation');
    expect(body.variables).toMatchObject({ mediaId: 21, progress: 12 });
    const headers = callAt(deps.calls, 0).init.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer tok_1');
  });

  it('collapses repeated equal-or-lower progress for the same title in one window', async () => {
    const deps = makeDeps([
      jsonResponse(200, { data: { Media: { mediaListEntry: null } } }),
      jsonResponse(200, FIXTURES.saveEntry),
      jsonResponse(200, {
        data: { Media: { mediaListEntry: { progress: 12, status: 'CURRENT' } } },
      }),
    ]);
    const anilist = await connected(deps);
    await anilist.scrobble(event(21, 12));
    // Same title, lower progress, moments later: suppressed.
    await anilist.scrobble(event(21, 10));
    expect(deps.calls).toHaveLength(3);
    expect(JSON.parse(String(callAt(deps.calls, 2).init.body)).query).toContain('mediaListEntry');
  });

  it('still sends when a different title is involved', async () => {
    const deps = makeDeps([
      jsonResponse(200, { data: { Media: { mediaListEntry: null } } }),
      jsonResponse(200, FIXTURES.saveEntry),
      jsonResponse(200, { data: { Media: { mediaListEntry: null } } }),
      jsonResponse(200, { data: { SaveMediaListEntry: { id: 988, mediaId: 22, progress: 5 } } }),
    ]);
    const anilist = await connected(deps);
    await anilist.scrobble(event(21, 12));
    await anilist.scrobble(event(22, 5));
    expect(deps.calls).toHaveLength(4);
  });

  it('keeps a mismatched receipt uncertain across drains without replaying the mutation', async () => {
    const item = event(21, 12);
    store.set('queue', [item]);
    store.set('history', [structuredClone(item)]);
    const deps = makeDeps([
      jsonResponse(200, { data: { Media: { mediaListEntry: null } } }),
      jsonResponse(200, { data: { SaveMediaListEntry: { id: 987, mediaId: 22, progress: 12 } } }),
    ]);
    await drain([await connected(deps)], deps.nowImpl());
    await drain([createAnilist(deps)], deps.nowImpl() + 86400000);
    expect(store.get('history')).toMatchObject([{ delivered: { anilist: 'uncertain' } }]);
    expect(deps.calls).toHaveLength(2);
  });

  it('clears credentials immediately on 401; there is no refresh path', async () => {
    store.set('backends:anilist', { accessToken: 'expired' });
    const deps = makeDeps([jsonResponse(401, {})]);
    const anilist = createAnilist({ ...deps });
    await expect(anilist.scrobble(event(21, 12))).rejects.toMatchObject({ status: 401 });
    expect(store.has('backends:anilist')).toBe(false);
  });

  it.each([0, 12.5])('does not invent an integer chapter for special unit %s', async (unit) => {
    const deps = makeDeps([]);
    const anilist = await connected(deps);
    await expect(anilist.scrobble(mangaEvent(300, unit))).rejects.toThrow(
      'requires a real episode or chapter',
    );
    expect(deps.calls).toHaveLength(0);
  });

  it('CS-031: reading chapter 5 raises AniList progress to 5', async () => {
    const deps = makeDeps([
      jsonResponse(200, { data: { Media: { mediaListEntry: null } } }),
      jsonResponse(200, { data: { SaveMediaListEntry: { id: 987, mediaId: 300, progress: 5 } } }),
    ]);
    const anilist = await connected(deps);
    await anilist.scrobble(mangaEvent(300, 5));
    const body = JSON.parse(String(callAt(deps.calls, 1).init.body));
    expect(body.variables).toMatchObject({ mediaId: 300, progress: 5 });
  });

  it('CS-031: re-reading chapter 3 after chapter 5 does not lower progress', async () => {
    const deps = makeDeps([
      jsonResponse(200, { data: { Media: { mediaListEntry: null } } }),
      jsonResponse(200, { data: { SaveMediaListEntry: { id: 987, mediaId: 300, progress: 5 } } }),
      jsonResponse(200, {
        data: { Media: { mediaListEntry: { progress: 5, status: 'CURRENT' } } },
      }),
    ]);
    const anilist = await connected(deps);
    await anilist.scrobble(mangaEvent(300, 5));
    // Re-reading chapter 3: should be suppressed, no second mutation.
    await anilist.scrobble(mangaEvent(300, 3));
    expect(deps.calls).toHaveLength(3);
    expect(JSON.parse(String(callAt(deps.calls, 2).init.body)).query).toContain('mediaListEntry');
  });

  it('CS-031: suppression survives a service worker restart', async () => {
    const deps = makeDeps([
      jsonResponse(200, { data: { Media: { mediaListEntry: null } } }),
      jsonResponse(200, { data: { SaveMediaListEntry: { id: 987, mediaId: 300, progress: 5 } } }),
      jsonResponse(200, {
        data: { Media: { mediaListEntry: { progress: 5, status: 'CURRENT' } } },
      }),
    ]);
    const anilist = await connected(deps);
    await anilist.scrobble(mangaEvent(300, 5));

    // A new backend instance represents a restarted service worker.
    const restarted = createAnilist({ ...deps });
    await restarted.scrobble(mangaEvent(300, 3));
    expect(deps.calls).toHaveLength(3);
    expect(JSON.parse(String(callAt(deps.calls, 2).init.body)).query).toContain('mediaListEntry');
  });
});

describe('DEF-022 AniList contract-shape verification (mocked transport)', () => {
  it('checks the live list progress before any mutation', async () => {
    store.set('backends:anilist', { accessToken: 'fixture' });
    const deps = makeDeps([
      jsonResponse(200, {
        data: { Media: { mediaListEntry: { progress: 12, status: 'CURRENT' } } },
      }),
    ]);
    await createAnilist(deps).scrobble(event(21, 3));
    expect(deps.calls).toHaveLength(1);
    const body = JSON.parse(String(callAt(deps.calls, 0).init.body));
    expect(body.query).toContain('mediaListEntry');
    expect(body.query).not.toContain('SaveMediaListEntry');
  });

  it('clears account-local progress on disconnect', async () => {
    store.set('backends:anilist', { accessToken: 'fixture' });
    store.set('backends:anilist:progress', { 21: 99 });
    await createAnilist().disconnect();
    expect(store.has('backends:anilist:progress')).toBe(false);
  });

  it('never fabricates an episode from a completion percentage', async () => {
    store.set('backends:anilist', { accessToken: 'fixture' });
    const e = event(21, 12);
    delete e.state.episode;
    const deps = makeDeps([jsonResponse(200, FIXTURES.saveEntry)]);
    await expect(createAnilist(deps).scrobble(e)).rejects.toMatchObject({ status: 400 });
    expect(deps.calls).toHaveLength(0);
  });
});

describe('DEF-022 AniList fail-closed contract-shape verification (mocked transport)', () => {
  it.each(['timeout', 'network', '429', '503'])(
    'aborts before mutation on preflight %s',
    async (failure) => {
      store.clear();
      store.set('backends:anilist', { accessToken: 'fixture' });
      const transport = vi.fn(async (_url: string | URL, _init?: RequestInit) => {
        if (failure === 'timeout') throw new DOMException('Fixture deadline', 'AbortError');
        if (failure === 'network') throw new TypeError('Fixture network failure');
        return new Response('{}', {
          status: Number(failure),
          headers: { 'Retry-After': '120' },
        });
      });
      const result = await createAnilist({ fetchImpl: transport })
        .scrobble(event(21, 3))
        .catch((error: unknown) => error);
      expect(transport).toHaveBeenCalledTimes(1);
      const body = JSON.parse(String(transport.mock.calls[0]?.[1]?.body));
      expect(body.query).toContain('mediaListEntry');
      expect(body.query).not.toContain('SaveMediaListEntry');
      if (failure === '429') {
        expect(result).toMatchObject({ status: 429, retryAfter: 120 });
      } else {
        expect(result).toMatchObject({ name: 'BeforeMediaMutationError' });
      }
    },
  );
});

describe('AniList callback validation', () => {
  it.each([
    'https://wrong.invalid/#access_token=fixture',
    'https://ext-id.chromiumapp.org/other#access_token=fixture',
    'https://ext-id.chromiumapp.org/?other=1#access_token=fixture',
    'https://ext-id.chromiumapp.org/#access_token=fixture&access_token=second',
    'https://ext-id.chromiumapp.org/#access_token=fixture&expires_in=-1',
    'https://ext-id.chromiumapp.org/#access_token=fixture&expires_in=0',
    'https://ext-id.chromiumapp.org/#access_token=fixture&expires_in=1&expires_in=2',
    'https://ext-id.chromiumapp.org/#access_token=fixture&error=denied',
  ])('refuses invalid callbacks without persisting credentials: %s', async (url) => {
    const deps = makeDeps([], url);
    await expect(createAnilist(deps).connect()).rejects.toThrow(/callback/i);
    expect(store.has('backends:anilist')).toBe(false);
    expect(deps.calls).toHaveLength(0);
  });
});

describe('AniList connection isolation', () => {
  it('keeps late receipts out of replacement connections', async () => {
    const deps = makeDeps([]);
    const adapter = createAnilist(deps);
    await adapter.connect();
    deps.fetchImpl.mockImplementationOnce(async () =>
      jsonResponse(200, { data: { Media: { mediaListEntry: null } } }),
    );
    deps.fetchImpl.mockImplementationOnce(async () => {
      await adapter.connect();
      return jsonResponse(200, FIXTURES.saveEntry);
    });
    await adapter.scrobble(event(21, 12));
    expect(store.has('backends:anilist:progress')).toBe(false);
  });

  it('never clears credentials installed while an old request is in flight', async () => {
    store.set('backends:anilist', { accessToken: 'old' });
    const fetchImpl = vi.fn(async () => {
      store.set('backends:anilist', { accessToken: 'new' });
      return jsonResponse(401, {});
    });
    await expect(createAnilist({ fetchImpl }).scrobble(event(21, 12))).rejects.toMatchObject({
      status: 401,
    });
    expect(store.get('backends:anilist')).toEqual({ accessToken: 'new' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('does not mutate using an account connected after progress preflight', async () => {
    store.set('backends:anilist', { accessToken: 'old' });
    const fetchImpl = vi.fn(async () => {
      store.set('backends:anilist', { accessToken: 'new' });
      return jsonResponse(200, { data: { Media: { mediaListEntry: null } } });
    });
    await expect(createAnilist({ fetchImpl }).scrobble(event(21, 12))).rejects.toMatchObject({
      name: 'BeforeMediaMutationError',
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('does not reconnect after a disconnect during authorization', async () => {
    const adapter = createAnilist({
      launchWebAuthFlowImpl: async () => {
        await createAnilist().disconnect();
        return 'https://ext-id.chromiumapp.org/#access_token=fixture';
      },
    });
    await expect(adapter.connect()).rejects.toThrow(/superseded/i);
    expect(store.has('backends:anilist')).toBe(false);
  });
});

describe('AniList mutation receipt boundary', () => {
  it.each([
    {},
    { id: 0, mediaId: 21, progress: 12 },
    { id: 42, mediaId: 21, progress: 11 },
    { id: 42, mediaId: 21, progress: 12.5 },
    { id: 42, progress: 12 },
    { id: 42, mediaId: 22, progress: 12 },
  ])('does not acknowledge an invalid success body %j', async (entry) => {
    store.set('backends:anilist', { accessToken: 'fixture' });
    const deps = makeDeps([
      jsonResponse(200, { data: { Media: { mediaListEntry: null } } }),
      jsonResponse(200, { data: { SaveMediaListEntry: entry } }),
    ]);
    await expect(createAnilist(deps).scrobble(event(21, 12))).rejects.toThrow(/unconfirmed/i);
    expect(store.has('backends:anilist:progress')).toBe(false);
    expect(deps.calls).toHaveLength(2);
  });
});
