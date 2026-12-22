import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRyot, RYOT_CONFIG_KEY, saveRyotConfig } from './ryot';
import type { ScrobbleEvent } from '../types';

const { store } = vi.hoisted(() => ({ store: new Map<string, unknown>() }));

vi.mock('wxt/browser', async () => ({
  browser: {
    storage: (await import('../test/fake-storage')).fakeStorage(store),
    permissions: { contains: async () => true },
  },
}));

function event(): ScrobbleEvent {
  return {
    id: 'evt-ryot',
    status: 'queued',
    attempts: 0,
    createdAt: 1700000000000,
    delivered: {},
    state: {
      connectorId: 'generic',
      kind: 'movie',
      url: 'https://example.com/movie',
      rawTitle: 'Fixture movie',
      progress: 1,
      paused: false,
      capturedAt: 1700000000000,
    },
    resolved: {
      kind: 'movie',
      title: 'Fixture movie',
      ids: { tmdb: 101 },
      confidence: 1,
      source: 'user',
    },
  };
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function stored(overrides: Record<string, unknown> = {}) {
  return {
    url: 'https://ryot.example.org/backend/graphql',
    token: 'ryot_token',
    accountId: 'old-generation',
    approvedEndpointFingerprint: 'fp',
    userId: 'user-1',
    ...overrides,
  };
}

describe('Ryot connection isolation and rejected-token recovery', () => {
  beforeEach(() => {
    store.clear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('rejects a superseded save and keeps the newer credentials', async () => {
    let releaseFirst!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let firstStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      firstStarted = resolve;
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string | URL, init?: RequestInit) => {
        const token = new Headers(init?.headers).get('authorization');
        if (token === 'Bearer ryot_first') {
          firstStarted();
          await gate;
        }
        return json(200, { data: { userDetails: { id: 'user-1' } } });
      }),
    );
    const first = saveRyotConfig('https://ryot.example.org', 'ryot_first');
    const rejection = expect(first).rejects.toThrow(/superseded/i);
    await started;
    await saveRyotConfig('https://ryot.example.org', 'ryot_second');
    releaseFirst();
    await rejection;
    expect(store.get(RYOT_CONFIG_KEY)).toMatchObject({ token: 'ryot_second' });
  });

  it('does not save credentials when account verification fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => json(200, { data: { userDetails: { id: 'user-1' } } })),
    );
    await saveRyotConfig('https://ryot.example.org', '   ').catch(() => undefined);
    expect(store.has(RYOT_CONFIG_KEY)).toBe(false);
  });

  it('clears credentials after a rejected account verification', async () => {
    store.set(RYOT_CONFIG_KEY, stored());
    const backend = createRyot({
      fetchImpl: vi.fn(async () => json(401, { errors: ['unauthorized'] })),
    });
    await expect(backend.scrobble(event())).rejects.toMatchObject({ status: 401 });
    expect(store.has(RYOT_CONFIG_KEY)).toBe(false);
  });

  it('keeps a newer connection generation when a late 401 has the same token', async () => {
    store.set(RYOT_CONFIG_KEY, stored());
    const backend = createRyot({
      fetchImpl: vi.fn(async () => {
        store.set(RYOT_CONFIG_KEY, stored({ accountId: 'new-generation' }));
        return json(401, { errors: ['unauthorized'] });
      }),
    });
    await expect(backend.scrobble(event())).rejects.toMatchObject({ status: 401 });
    expect(store.get(RYOT_CONFIG_KEY)).toMatchObject({ accountId: 'new-generation' });
  });
});
