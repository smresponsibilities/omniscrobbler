import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createHardcover, HARDCOVER_TOKEN_KEY } from './hardcover';
import type { ScrobbleEvent } from '../types';

const store = new Map<string, unknown>();

vi.mock('wxt/browser', () => ({
  browser: {
    storage: {
      local: {
        async get(key: string | string[]) {
          if (Array.isArray(key)) {
            const out: Record<string, unknown> = {};
            for (const k of key) {
              if (store.has(k)) out[k] = store.get(k);
            }
            return out;
          }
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
          books: [
            {
              id: 1042,
              title: 'Dune',
              release_year: 1965,
              slug: 'dune',
            },
          ],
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
          data: {
            insert_user_book: { affected_rows: 1 },
          },
        }),
      };
    });

    const backend = createHardcover({ fetchImpl: fetchMock });
    await backend.scrobble(fakeEvent());

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(capturedBody.variables.bookId).toBe(1042);
    expect(capturedBody.variables.statusId).toBe(3); // Read
  });

  it('marks status as currently reading (status_id 2) when progress is below completion threshold', async () => {
    store.set(HARDCOVER_TOKEN_KEY, { token: 'hc_test_token' });

    let capturedBody: any;
    const fetchMock = vi.fn().mockImplementation(async (_url, init) => {
      capturedBody = JSON.parse(init.body);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          data: {
            insert_user_book: { affected_rows: 1 },
          },
        }),
      };
    });

    const backend = createHardcover({ fetchImpl: fetchMock });
    const inProgressEvent = fakeEvent({
      state: {
        ...fakeEvent().state,
        progress: 0.4,
      },
    });

    await backend.scrobble(inProgressEvent);
    expect(capturedBody.variables.statusId).toBe(2); // Currently Reading
  });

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
