import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  connectKOSync,
  createKOSync,
  KOSYNC_CONFIG_KEY,
  parseDocumentMappings,
  saveKOSyncConfig,
} from './kosync';
import type { ScrobbleEvent } from '../types';

const { store } = vi.hoisted(() => ({ store: new Map<string, unknown>() }));

vi.mock('wxt/browser', async () => ({
  browser: {
    storage: (await import('../test/fake-storage')).fakeStorage(store),
  },
}));

function fakeEvent(overrides: Partial<ScrobbleEvent> = {}): ScrobbleEvent {
  return {
    id: 'evt-reading-1',
    status: 'queued',
    attempts: 0,
    createdAt: 1700000000000,
    delivered: {},
    state: {
      connectorId: 'generic-reading',
      kind: 'novel',
      url: 'https://example.com/books/three-body-problem',
      rawTitle: 'The Three-Body Problem',
      chapter: 14,
      progress: 0.85,
      paused: false,
      capturedAt: 1700000000000,
    },
    ...overrides,
  };
}

describe('kosync backend', () => {
  beforeEach(() => {
    store.clear();
  });

  it('reports not connected when no config is stored, connected when complete', async () => {
    const backend = createKOSync();
    expect(await backend.isConnected()).toBe(false);

    store.set(KOSYNC_CONFIG_KEY, {
      url: 'https://sync.koreader.rocks',
      username: 'alice',
      userkey: '0123456789abcdef0123456789abcdef',
      documentMappings: {
        'https://example.com/books/three-body-problem': {
          digest: '0123456789abcdef0123456789abcdef',
          positions: { 'chapter:14': '56' },
          percentages: { 'chapter:14': 0.85 },
        },
      },
    });
    expect(await backend.isConnected()).toBe(true);
  });

  it('supports novel and manga with needsResolution false', () => {
    const backend = createKOSync();
    expect(backend.supports).toEqual(['novel', 'manga']);
    expect(backend.needsResolution).toBe(false);
  });

  it('sends PUT to /syncs/progress with auth headers and reading payload', async () => {
    store.set(KOSYNC_CONFIG_KEY, {
      url: 'https://sync.koreader.rocks',
      username: 'alice',
      userkey: '0123456789abcdef0123456789abcdef',
      documentMappings: {
        'https://example.com/books/three-body-problem': {
          digest: '0123456789abcdef0123456789abcdef',
          positions: { 'chapter:14': '56' },
          percentages: { 'chapter:14': 0.85 },
        },
      },
    });

    let capturedUrl: string | undefined;
    let capturedInit: RequestInit | undefined;

    const fetchMock = vi.fn().mockImplementation(async (url, init) => {
      capturedUrl = String(url);
      capturedInit = init;
      return {
        ok: true,
        status: 200,
        json: async () => ({}),
      };
    });

    const backend = createKOSync({ fetchImpl: fetchMock });
    const chapter = fakeEvent();
    chapter.state.progress = 1;
    await backend.scrobble(chapter);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(capturedUrl).toBe('https://sync.koreader.rocks/syncs/progress');
    expect(capturedInit?.method).toBe('PUT');

    const headers = capturedInit?.headers as Record<string, string>;
    expect(headers['x-auth-user']).toBe('alice');
    expect(headers['x-auth-key']).toBe('0123456789abcdef0123456789abcdef');

    const body = JSON.parse(String(capturedInit?.body));
    expect(body.document).toBe('0123456789abcdef0123456789abcdef');
    expect(body.percentage).toBe(0.85);
    expect(body.progress).toBe('56');
    expect(body.device).toBe('omniscrobbler');
  });

  it('throws HttpError 401 on authentication failure', async () => {
    store.set(KOSYNC_CONFIG_KEY, {
      url: 'https://sync.koreader.rocks',
      username: 'alice',
      userkey: '0123456789abcdef0123456789abcdef',
      documentMappings: {
        'https://example.com/books/three-body-problem': {
          digest: '0123456789abcdef0123456789abcdef',
          positions: { 'chapter:14': '56' },
          percentages: { 'chapter:14': 0.85 },
        },
      },
    });

    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 401,
      statusText: 'Unauthorized',
      text: async () => 'Unauthorized',
    });

    const backend = createKOSync({ fetchImpl: fetchMock });
    await expect(backend.scrobble(fakeEvent())).rejects.toThrow('kosync returned 401');
  });

  it('clears credentials on disconnect', async () => {
    store.set(KOSYNC_CONFIG_KEY, {
      url: 'https://sync.koreader.rocks',
      username: 'alice',
      userkey: '0123456789abcdef0123456789abcdef',
      documentMappings: {
        'https://example.com/books/three-body-problem': {
          digest: '0123456789abcdef0123456789abcdef',
          positions: { 'chapter:14': '56' },
          percentages: { 'chapter:14': 0.85 },
        },
      },
    });
    const backend = createKOSync();
    await backend.disconnect();
    expect(store.has(KOSYNC_CONFIG_KEY)).toBe(false);
  });
});

it('rejects unsafe KOSync configuration at save and request time', async () => {
  const cfg = { url: 'http://169.254.169.254', username: 'fixture', userkey: 'fixture' };
  store.clear();
  await expect(saveKOSyncConfig(cfg)).rejects.toThrow();
  store.set(KOSYNC_CONFIG_KEY, cfg);
  const fetchImpl = vi.fn().mockResolvedValue(new Response('{}'));
  await expect(createKOSync({ fetchImpl }).scrobble(fakeEvent())).rejects.toThrow();
  expect(fetchImpl).not.toHaveBeenCalled();
});

it('allows an explicitly configured local KOSync server without following redirects', async () => {
  const cfg = {
    url: 'http://127.0.0.1:8080/',
    username: 'fixture',
    userkey: '0123456789abcdef0123456789abcdef',
    documentMappings: {
      'https://example.com/books/three-body-problem': {
        digest: '0123456789abcdef0123456789abcdef',
        positions: { 'chapter:14': '56' },
        percentages: { 'chapter:14': 0.85 },
      },
    },
    allowLocalNetwork: true,
  };
  await saveKOSyncConfig(cfg);
  const fetchImpl = vi.fn().mockImplementation(async () => new Response('{}'));
  await createKOSync({ fetchImpl }).scrobble(fakeEvent());
  expect(fetchImpl).toHaveBeenCalledWith(
    'http://127.0.0.1:8080/syncs/progress',
    expect.objectContaining({ redirect: 'error', credentials: 'omit' }),
  );
});

describe('DEF-022 KOReader contract-shape verification (mocked transport)', () => {
  const digest = '0123456789abcdef0123456789abcdef';
  const url = 'https://example.com/books/three-body-problem';

  beforeEach(() => {
    store.clear();
    store.set(KOSYNC_CONFIG_KEY, {
      url: 'https://sync.koreader.rocks',
      username: 'fixture',
      userkey: '0123456789abcdef0123456789abcdef',
      documentMappings: {
        [url]: {
          digest,
          positions: { 'chapter:14': '56' },
          percentages: { 'chapter:14': 0.85 },
        },
      },
    });
  });

  it('refuses a legacy mapping without whole-document percentage before any network call', async () => {
    store.set(KOSYNC_CONFIG_KEY, {
      url: 'https://sync.koreader.rocks',
      username: 'fixture',
      userkey: digest,
      documentMappings: { [url]: { digest, positions: { 'chapter:14': '56' } } },
    });
    const transport = vi.fn();
    await expect(createKOSync({ fetchImpl: transport }).scrobble(fakeEvent())).rejects.toThrow(
      'whole-document progress',
    );
    expect(transport).not.toHaveBeenCalled();
  });

  it('uses the actual mapped digest and reads remote progress before PUT', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const transport = vi.fn(async (url: string | URL, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} });
      return new Response(JSON.stringify({ document: digest, percentage: 0.3 }), { status: 200 });
    });
    await createKOSync({ fetchImpl: transport }).scrobble(fakeEvent());
    expect(calls).toHaveLength(2);
    expect(calls[0]?.url).toBe('https://sync.koreader.rocks/syncs/progress/' + digest);
    expect(calls[0]?.init.method ?? 'GET').toBe('GET');
    expect(new Headers(calls[0]?.init.headers).get('accept')).toBe(
      'application/vnd.koreader.v1+json',
    );
    expect(calls[1]?.init.method).toBe('PUT');
    expect(JSON.parse(String(calls[1]?.init.body))).toMatchObject({
      document: digest,
      progress: '56',
    });
  });

  it('does not regress remote reading progress', async () => {
    const transport = vi.fn(
      async (_url: string | URL, _init?: RequestInit) =>
        new Response(JSON.stringify({ document: digest, percentage: 0.95 }), { status: 200 }),
    );
    await createKOSync({ fetchImpl: transport }).scrobble(fakeEvent());
    expect(transport).toHaveBeenCalledTimes(1);
    expect(transport.mock.calls[0]?.[0]).toBe(
      'https://sync.koreader.rocks/syncs/progress/' + digest,
    );
    expect(transport.mock.calls[0]?.[1]?.method ?? 'GET').toBe('GET');
  });

  it('does not invent a document identity from a title when mapping is absent', async () => {
    store.set(KOSYNC_CONFIG_KEY, {
      url: 'https://sync.koreader.rocks',
      username: 'fixture',
      userkey: '0123456789abcdef0123456789abcdef',
    });
    const transport = vi.fn(async () => new Response('{}', { status: 200 }));
    await expect(
      createKOSync({ fetchImpl: transport }).scrobble(fakeEvent()),
    ).rejects.toMatchObject({
      status: 400,
    });
    expect(transport).not.toHaveBeenCalled();
  });
});

describe('DEF-022 KOSync fail-closed contract-shape verification (mocked transport)', () => {
  it.each(['timeout', 'network', '429', '503'])(
    'aborts before mutation on preflight %s',
    async (failure) => {
      store.clear();
      store.set(KOSYNC_CONFIG_KEY, {
        url: 'https://sync.koreader.rocks',
        username: 'fixture',
        userkey: '0123456789abcdef0123456789abcdef',
        documentMappings: {
          'https://example.com/books/three-body-problem': {
            digest: '0123456789abcdef0123456789abcdef',
            positions: { 'chapter:14': '56' },
            percentages: { 'chapter:14': 0.85 },
          },
        },
      });
      const transport = vi.fn(async (_url: string | URL, _init?: RequestInit) => {
        if (failure === 'timeout') throw new DOMException('Fixture deadline', 'AbortError');
        if (failure === 'network') throw new TypeError('Fixture network failure');
        return new Response('{}', {
          status: Number(failure),
          headers: { 'Retry-After': '120' },
        });
      });
      const result = await createKOSync({ fetchImpl: transport })
        .scrobble(fakeEvent())
        .catch((error: unknown) => error);
      expect(transport).toHaveBeenCalledTimes(1);
      expect(transport.mock.calls[0]?.[1]?.method ?? 'GET').toBe('GET');
      if (failure === '429') {
        expect(result).toMatchObject({ status: 429, retryAfter: 120 });
      } else {
        expect(result).toMatchObject({ name: 'BeforeMediaMutationError' });
      }
    },
  );
});

describe('DEF-022 KOSync absent remote progress (contract-shape verification)', () => {
  it.each([404, 200])('allows a PUT after absent-document HTTP %i', async (status) => {
    store.clear();
    store.set(KOSYNC_CONFIG_KEY, {
      url: 'https://sync.koreader.rocks',
      username: 'fixture',
      userkey: '0123456789abcdef0123456789abcdef',
      documentMappings: {
        'https://example.com/books/three-body-problem': {
          digest: '0123456789abcdef0123456789abcdef',
          positions: { 'chapter:14': '56' },
          percentages: { 'chapter:14': 0.85 },
        },
      },
    });
    const transport = vi.fn(async (_url: string | URL, init?: RequestInit) => {
      if (init?.method === 'PUT') return new Response('{}', { status: 200 });
      return new Response('{}', { status });
    });
    await createKOSync({ fetchImpl: transport }).scrobble(fakeEvent());
    expect(transport).toHaveBeenCalledTimes(2);
    expect(transport.mock.calls[0]?.[1]?.method ?? 'GET').toBe('GET');
    expect(transport.mock.calls[1]?.[1]?.method).toBe('PUT');
    expect(JSON.parse(String(transport.mock.calls[1]?.[1]?.body))).toMatchObject({
      document: '0123456789abcdef0123456789abcdef',
      progress: '56',
    });
  });
});

describe('DEF-022 KOSync explicit document mappings', () => {
  it('normalizes source URLs and requires genuine digest-shaped values', () => {
    const digest = '0123456789ABCDEF0123456789ABCDEF';
    expect(
      parseDocumentMappings(
        JSON.stringify({
          'https://example.com/book?private=1#chapter': {
            digest,
            positions: { 'chapter:1': '56' },
          },
        }),
      ),
    ).toEqual({
      'https://example.com/book': {
        digest: digest.toLowerCase(),
        positions: { 'chapter:1': '56' },
      },
    });
    expect(() =>
      parseDocumentMappings(
        JSON.stringify({
          'https://example.com/book': { digest: 'Book title', positions: { 'chapter:1': '56' } },
        }),
      ),
    ).toThrow();
  });
});

describe('KOSync connection isolation and rejected-credential recovery', () => {
  const digest = '0123456789abcdef0123456789abcdef';
  const source = 'https://example.com/books/three-body-problem';

  function config(overrides: Record<string, unknown> = {}) {
    return {
      url: 'https://sync.koreader.rocks',
      username: 'alice',
      userkey: digest,
      documentMappings: {
        [source]: {
          digest,
          positions: { 'chapter:14': '56' },
          percentages: { 'chapter:14': 0.85 },
        },
      },
      ...overrides,
    };
  }

  beforeEach(() => {
    store.clear();
  });

  it('verifies credentials before saving and stores one connection generation', async () => {
    const fetchImpl = vi.fn(async () => new Response('{}', { status: 200 }));
    await connectKOSync(config(), { fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(String((fetchImpl.mock.calls[0] as unknown[])[0])).toBe(
      'https://sync.koreader.rocks/users/auth',
    );
    expect(store.get(KOSYNC_CONFIG_KEY)).toMatchObject({
      username: 'alice',
      userkey: digest,
      accountId: expect.any(String),
    });
  });

  it('rejects an unsuccessful authentication response without saving credentials', async () => {
    const fetchImpl = vi.fn(async () => new Response('{}', { status: 401 }));
    await expect(connectKOSync(config(), { fetchImpl })).rejects.toThrow(/401/);
    expect(store.has(KOSYNC_CONFIG_KEY)).toBe(false);
    expect(store.has('authorization-attempt:backends:kosync')).toBe(false);
  });

  it('rejects invalid credentials before any request', async () => {
    const fetchImpl = vi.fn();
    await expect(connectKOSync(config({ userkey: 'not-a-digest' }), { fetchImpl })).rejects.toThrow(
      /MD5/i,
    );
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(store.has(KOSYNC_CONFIG_KEY)).toBe(false);
  });

  it('rejects a superseded connect and keeps the newer credentials', async () => {
    let releaseFirst!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let firstStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      firstStarted = resolve;
    });
    const fetchImpl = vi.fn(async (_url: string | URL, init?: RequestInit) => {
      const user = new Headers(init?.headers).get('x-auth-user');
      if (user === 'alice_first') {
        firstStarted();
        await gate;
      }
      return new Response('{}', { status: 200 });
    });
    const first = connectKOSync(config({ username: 'alice_first' }), { fetchImpl });
    const rejection = expect(first).rejects.toThrow(/superseded/i);
    await started;
    await connectKOSync(config({ username: 'alice_second' }), { fetchImpl });
    releaseFirst();
    await rejection;
    expect(store.get(KOSYNC_CONFIG_KEY)).toMatchObject({ username: 'alice_second' });
  });

  it('rejects a connect that a disconnect invalidated', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let started!: () => void;
    const ready = new Promise<void>((resolve) => {
      started = resolve;
    });
    const fetchImpl = vi.fn(async () => {
      started();
      await gate;
      return new Response('{}', { status: 200 });
    });
    const pending = connectKOSync(config(), { fetchImpl });
    const rejection = expect(pending).rejects.toThrow(/superseded/i);
    await ready;
    await createKOSync().disconnect();
    release();
    await rejection;
    expect(store.has(KOSYNC_CONFIG_KEY)).toBe(false);
  });

  it.each(['GET', 'PUT'])('clears credentials after a rejected %s request', async (method) => {
    store.set(KOSYNC_CONFIG_KEY, config());
    const fetchImpl = vi.fn(async (_url: string | URL, init?: RequestInit) => {
      if (method === 'PUT' && init?.method !== 'PUT')
        return new Response(JSON.stringify({ document: digest, percentage: 0.3 }), {
          status: 200,
        });
      return new Response('{}', { status: 401 });
    });
    await expect(createKOSync({ fetchImpl }).scrobble(fakeEvent())).rejects.toMatchObject({
      status: 401,
    });
    expect(store.has(KOSYNC_CONFIG_KEY)).toBe(false);
  });

  it('keeps a newer connection generation when a late 401 has the same credentials', async () => {
    store.set(KOSYNC_CONFIG_KEY, { ...config(), accountId: 'old-generation' });
    const fetchImpl = vi.fn(async () => {
      store.set(KOSYNC_CONFIG_KEY, { ...config(), accountId: 'new-generation' });
      return new Response('{}', { status: 401 });
    });
    await expect(createKOSync({ fetchImpl }).scrobble(fakeEvent())).rejects.toMatchObject({
      status: 401,
    });
    expect(store.get(KOSYNC_CONFIG_KEY)).toMatchObject({ accountId: 'new-generation' });
  });
});
