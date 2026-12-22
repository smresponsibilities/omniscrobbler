import { beforeEach, describe, expect, it, vi } from 'vitest';
import { connectHardcover, createHardcover, HARDCOVER_TOKEN_KEY } from './hardcover';
import type { ScrobbleEvent } from '../types';

const { store } = vi.hoisted(() => ({ store: new Map<string, unknown>() }));

vi.mock('wxt/browser', async () => ({
  browser: {
    storage: (await import('../test/fake-storage')).fakeStorage(store),
  },
}));

function fakeEvent(overrides: Partial<ScrobbleEvent> = {}): ScrobbleEvent {
  return {
    id: 'evt-123',
    status: 'queued',
    attempts: 0,
    createdAt: Date.now(),
    delivered: {},
    state: {
      connectorId: 'book-template',
      kind: 'novel',
      url: 'https://hardcover.app/books/dune',
      rawTitle: 'Dune',
      progress: 0.95,
      paused: false,
      capturedAt: Date.now(),
    },
    resolved: {
      kind: 'novel',
      title: 'Dune',
      year: 1965,
      ids: { hardcover: 1042 },
      confidence: 1,
      source: 'search',
    },
    ...overrides,
  };
}

describe('hardcover backend', () => {
  beforeEach(() => {
    store.clear();
  });

  it('reports not connected when no token is stored, connected when present', async () => {
    const backend = createHardcover();
    expect(await backend.isConnected()).toBe(false);

    store.set(HARDCOVER_TOKEN_KEY, { token: 'hc_test_token' });
    expect(await backend.isConnected()).toBe(true);
  });

  it('searches books using GraphQL query and maps results to ResolvedMedia', async () => {
    store.set(HARDCOVER_TOKEN_KEY, { token: 'hc_test_token' });

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        data: {
          search: {
            results: { hits: [{ document: { id: '1042', title: 'Dune', release_year: 1965 } }] },
          },
        },
      }),
    });

    const backend = createHardcover({ fetchImpl: fetchMock });
    const results = await backend.search('Dune', 'novel');

    expect(results).toHaveLength(1);
    expect(results[0]).toEqual({
      kind: 'novel',
      title: 'Dune',
      year: 1965,
      ids: { hardcover: 1042 },
      confidence: 1,
      source: 'search',
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const call = fetchMock.mock.calls[0];
    expect(call).toBeDefined();
    const [url, init] = call!;
    expect(url).toBe('https://api.hardcover.app/v1/graphql');
    expect(init.headers['authorization']).toBe('Bearer hc_test_token');
  });

  it('returns empty results when searching for non-novel media kind', async () => {
    const fetchMock = vi.fn();
    const backend = createHardcover({ fetchImpl: fetchMock });
    const results = await backend.search('Inception', 'movie');
    expect(results).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('scrobbles reading event by sending GraphQL user_book update mutation', async () => {
    store.set(HARDCOVER_TOKEN_KEY, { token: 'hc_test_token' });

    let capturedBody: any;
    const fetchMock = vi.fn().mockImplementation(async (_url, init) => {
      capturedBody = JSON.parse(init.body);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          data: { me: [{ id: 7 }], user_books: [], insert_user_book: { id: 99, error: null } },
        }),
      };
    });

    const backend = createHardcover({ fetchImpl: fetchMock });
    await backend.scrobble(fakeEvent());

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(capturedBody.variables.object.book_id).toBe(1042);
    expect(capturedBody.variables.object.status_id).toBe(2); // Reading, not whole-book Read
  });

  it.each([0.4, 1])(
    'keeps chapter progress %s as currently reading, not Read',
    async (progress) => {
      store.set(HARDCOVER_TOKEN_KEY, { token: 'hc_test_token' });

      let capturedBody: any;
      const fetchMock = vi.fn().mockImplementation(async (_url, init) => {
        capturedBody = JSON.parse(init.body);
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: { me: [{ id: 7 }], user_books: [], insert_user_book: { id: 99, error: null } },
          }),
        };
      });

      const backend = createHardcover({ fetchImpl: fetchMock });
      const inProgressEvent = fakeEvent({
        state: {
          ...fakeEvent().state,
          progress,
          chapter: 14,
        },
      });

      await backend.scrobble(inProgressEvent);
      expect(capturedBody.variables.object.status_id).toBe(2); // Currently Reading
    },
  );

  it('throws HttpError 401 when API token is invalid or rejected', async () => {
    store.set(HARDCOVER_TOKEN_KEY, { token: 'bad_token' });

    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 401,
      statusText: 'Unauthorized',
      text: async () => 'Invalid token',
    });

    const backend = createHardcover({ fetchImpl: fetchMock });
    await expect(backend.scrobble(fakeEvent())).rejects.toThrow('hardcover error: 401');
  });

  it('clears token on disconnect', async () => {
    store.set(HARDCOVER_TOKEN_KEY, { token: 'hc_test_token' });
    const backend = createHardcover();
    await backend.disconnect();
    expect(store.has(HARDCOVER_TOKEN_KEY)).toBe(false);
  });
});

describe('DEF-021 Hardcover contract-shape verification (mocked transport)', () => {
  beforeEach(() => {
    store.clear();
    store.set(HARDCOVER_TOKEN_KEY, { token: 'fixture' });
  });

  const reply = (data: unknown) => new Response(JSON.stringify({ data }), { status: 200 });

  it('uses search rather than the blocked _ilike filter', async () => {
    const transport = vi.fn(async () =>
      reply({
        search: {
          results: { hits: [{ document: { id: '1042', title: 'Dune', release_year: 1965 } }] },
        },
      }),
    );
    const rows = await createHardcover({ fetchImpl: transport }).search('Dune', 'novel');
    expect(rows).toMatchObject([{ title: 'Dune', ids: { hardcover: 1042 }, year: 1965 }]);
  });

  it('preserves a Read book instead of downgrading it', async () => {
    const calls: string[] = [];
    const transport = vi.fn(async (_url: string | URL, init?: RequestInit) => {
      const { query } = JSON.parse(String(init?.body));
      calls.push(query);
      return reply({
        me: [{ id: 7 }],
        user_books: [{ id: 99, status_id: 3 }],
        insert_user_book: { id: 99, error: null },
      });
    });
    const e = fakeEvent();
    e.state.progress = 0.5;
    await createHardcover({ fetchImpl: transport }).scrobble(e);
    expect(calls.some((query) => query.includes('user_books'))).toBe(true);
    expect(calls.some((query) => /mutation\s/i.test(query))).toBe(false);
  });

  it('rejects null me before a media mutation', async () => {
    const transport = vi.fn(async () => reply({ me: null }));
    await expect(
      createHardcover({ fetchImpl: transport }).scrobble(fakeEvent()),
    ).rejects.toMatchObject({
      status: 401,
    });
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it('preserves credentials on capacity refusal and reports its distinct cause', async () => {
    const transport = vi.fn(
      async () =>
        new Response(JSON.stringify({ errors: ['request_exceeds_capacity'] }), { status: 403 }),
    );
    await expect(
      createHardcover({ fetchImpl: transport }).scrobble(fakeEvent()),
    ).rejects.toMatchObject({
      status: 403,
      authFailed: false,
      message: expect.stringContaining('capacity'),
    });
    expect(store.get(HARDCOVER_TOKEN_KEY)).toEqual({ token: 'fixture' });
  });

  it('keeps a newer token when a late 401 belongs to the replaced one', async () => {
    const transport = vi.fn(async () => {
      store.set(HARDCOVER_TOKEN_KEY, { token: 'newer' });
      return new Response('{}', { status: 401 });
    });
    await expect(
      createHardcover({ fetchImpl: transport }).scrobble(fakeEvent()),
    ).rejects.toMatchObject({ status: 401 });
    expect(store.get(HARDCOVER_TOKEN_KEY)).toEqual({ token: 'newer' });
  });

  it('keeps a newer token when a late empty account result belongs to the replaced one', async () => {
    const transport = vi.fn(async () => {
      store.set(HARDCOVER_TOKEN_KEY, { token: 'newer' });
      return reply({ me: null });
    });
    await expect(
      createHardcover({ fetchImpl: transport }).scrobble(fakeEvent()),
    ).rejects.toMatchObject({ status: 401 });
    expect(store.get(HARDCOVER_TOKEN_KEY)).toEqual({ token: 'newer' });
  });

  it('disconnects on a definitive 401', async () => {
    const transport = vi.fn(async () => new Response('{}', { status: 401 }));
    await expect(
      createHardcover({ fetchImpl: transport }).scrobble(fakeEvent()),
    ).rejects.toMatchObject({
      status: 401,
      authFailed: true,
    });
    expect(store.has(HARDCOVER_TOKEN_KEY)).toBe(false);
  });

  it('exposes a rate-limit retry delay without dropping credentials', async () => {
    const transport = vi.fn(
      async () => new Response('{}', { status: 429, headers: { 'Retry-After': '120' } }),
    );
    await expect(
      createHardcover({ fetchImpl: transport }).scrobble(fakeEvent()),
    ).rejects.toMatchObject({
      status: 429,
      retryAfter: 120,
    });
    expect(store.has(HARDCOVER_TOKEN_KEY)).toBe(true);
  });

  it('classifies a GraphQL read timeout as preflight rather than uncertain delivery', async () => {
    const transport = vi.fn(async () => {
      throw new DOMException('Fixture deadline', 'AbortError');
    });
    await expect(
      createHardcover({ fetchImpl: transport }).scrobble(fakeEvent()),
    ).rejects.toMatchObject({
      name: 'BeforeMediaMutationError',
    });
  });

  it('uses the singular action input and checks the action result', async () => {
    const queries: string[] = [];
    const transport = vi.fn(async (_url: string | URL, init?: RequestInit) => {
      const { query } = JSON.parse(String(init?.body));
      queries.push(query);
      return reply({
        me: [{ id: 7 }],
        user_books: [],
        insert_user_book: { id: 99, error: null },
      });
    });
    await createHardcover({ fetchImpl: transport }).scrobble(fakeEvent());
    const mutation = queries.find((query) => /mutation\s/i.test(query));
    expect(mutation).toMatch(/insert_user_book\(\s*object\s*:/);
    expect(mutation).not.toContain('on_conflict');
  });

  it('does not acknowledge a non-null action error', async () => {
    const transport = vi.fn(async () =>
      reply({ me: [{ id: 7 }], user_books: [], insert_user_book: { id: null, error: 'Denied' } }),
    );
    await expect(createHardcover({ fetchImpl: transport }).scrobble(fakeEvent())).rejects.toThrow();
  });
});

describe('Hardcover connection isolation and rejected-token recovery', () => {
  beforeEach(() => {
    store.clear();
  });

  it('verifies the account and saves the trimmed token', async () => {
    const transport = vi.fn(
      async () => new Response(JSON.stringify({ data: { me: [{ id: 7 }] } }), { status: 200 }),
    );
    await connectHardcover('  hc_token  ', { fetchImpl: transport });
    expect(store.get(HARDCOVER_TOKEN_KEY)).toMatchObject({
      token: 'hc_token',
      accountId: expect.any(String),
    });
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it.each([['empty token', '   ']])(
    'rejects an %s without a request or saved credentials',
    async (_label, token) => {
      const transport = vi.fn();
      await expect(connectHardcover(token, { fetchImpl: transport })).rejects.toThrow(/token/i);
      expect(transport).not.toHaveBeenCalled();
      expect(store.has(HARDCOVER_TOKEN_KEY)).toBe(false);
    },
  );

  it.each([
    ['401 response', new Response('{}', { status: 401 })],
    ['empty account list', new Response(JSON.stringify({ data: { me: [] } }), { status: 200 })],
    [
      'GraphQL error',
      new Response(JSON.stringify({ errors: [{ message: 'Denied' }] }), { status: 200 }),
    ],
  ])('rejects an invalid verification (%s) without saving credentials', async (_label, reply) => {
    const transport = vi.fn(async () => reply);
    await expect(connectHardcover('hc_bad', { fetchImpl: transport })).rejects.toThrow();
    expect(store.has(HARDCOVER_TOKEN_KEY)).toBe(false);
    expect(store.has('authorization-attempt:backends:hardcover')).toBe(false);
  });

  it('rejects a superseded connect and keeps the newer token', async () => {
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let firstStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      firstStarted = resolve;
    });
    const transport = vi.fn(async (_url: string | URL, init?: RequestInit) => {
      const token = new Headers(init?.headers).get('authorization');
      if (token === 'Bearer hc_first') {
        firstStarted();
        await firstGate;
      }
      return new Response(JSON.stringify({ data: { me: [{ id: 7 }] } }), { status: 200 });
    });
    const first = connectHardcover('hc_first', { fetchImpl: transport });
    const rejection = expect(first).rejects.toThrow(/superseded/i);
    await started;
    await connectHardcover('hc_second', { fetchImpl: transport });
    releaseFirst();
    await rejection;
    expect(store.get(HARDCOVER_TOKEN_KEY)).toMatchObject({ token: 'hc_second' });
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
    const transport = vi.fn(async () => {
      started();
      await gate;
      return new Response(JSON.stringify({ data: { me: [{ id: 7 }] } }), { status: 200 });
    });
    const pending = connectHardcover('hc_late', { fetchImpl: transport });
    const rejection = expect(pending).rejects.toThrow(/superseded/i);
    await ready;
    await createHardcover().disconnect();
    release();
    await rejection;
    expect(store.has(HARDCOVER_TOKEN_KEY)).toBe(false);
  });

  it('keeps a newer connection generation when a late 401 has the same token', async () => {
    store.set(HARDCOVER_TOKEN_KEY, { token: 'same', accountId: 'old-generation' });
    const transport = vi.fn(async () => {
      store.set(HARDCOVER_TOKEN_KEY, { token: 'same', accountId: 'new-generation' });
      return new Response('{}', { status: 401 });
    });
    await expect(
      createHardcover({ fetchImpl: transport }).scrobble(fakeEvent()),
    ).rejects.toMatchObject({ status: 401 });
    expect(store.get(HARDCOVER_TOKEN_KEY)).toEqual({
      token: 'same',
      accountId: 'new-generation',
    });
  });
});

describe('DEF-021 Hardcover fail-closed contract-shape verification (mocked transport)', () => {
  it.each(['timeout', 'network', '429', '503'])(
    'aborts before mutation on preflight %s',
    async (failure) => {
      store.clear();
      store.set(HARDCOVER_TOKEN_KEY, { token: 'fixture' });
      const transport = vi.fn(async (_url: string | URL, _init?: RequestInit) => {
        if (failure === 'timeout') throw new DOMException('Fixture deadline', 'AbortError');
        if (failure === 'network') throw new TypeError('Fixture network failure');
        return new Response('{}', {
          status: Number(failure),
          headers: { 'Retry-After': '120' },
        });
      });
      const result = await createHardcover({ fetchImpl: transport })
        .scrobble(fakeEvent())
        .catch((error: unknown) => error);
      expect(transport).toHaveBeenCalledTimes(1);
      const body = JSON.parse(String(transport.mock.calls[0]?.[1]?.body));
      expect(body.query).not.toMatch(/mutation\s/i);
      if (failure === '429') {
        expect(result).toMatchObject({ status: 429, retryAfter: 120 });
      } else {
        expect(result).toMatchObject({ name: 'BeforeMediaMutationError' });
      }
    },
  );
});

it('DEF-021 a response-body abort during preflight cannot dispatch a mutation', async () => {
  store.clear();
  store.set(HARDCOVER_TOKEN_KEY, { token: 'fixture' });
  const transport = vi.fn(async (_url: string | URL, init?: RequestInit) => {
    expect(JSON.parse(String(init?.body)).query).not.toMatch(/mutation\s/i);
    const response = new Response('{}');
    vi.spyOn(response, 'json').mockRejectedValue(new DOMException('Body deadline', 'AbortError'));
    return response;
  });
  await expect(
    createHardcover({ fetchImpl: transport }).scrobble(fakeEvent()),
  ).rejects.toMatchObject({ name: 'BeforeMediaMutationError' });
  expect(transport).toHaveBeenCalledTimes(1);
});
