import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createKitsu } from './kitsu';
import type { ScrobbleEvent } from '../types';

const { storageStore } = vi.hoisted(() => ({ storageStore: new Map<string, unknown>() }));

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

vi.mock('wxt/browser', async () => ({
  browser: {
    storage: (await import('../test/fake-storage')).fakeStorage(storageStore),
  },
}));

function makeEvent(
  kind: 'anime' | 'manga',
  mediaId: string,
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
      ids: { kitsu: mediaId },
      confidence: 1,
      source: 'cache' as const,
    },
  };
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/vnd.api+json' },
  });
}

type RecordedCall = { url: string; init: RequestInit };

function makeDeps(responses: Array<Response | Error>) {
  const calls: RecordedCall[] = [];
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
  return { calls, fetchImpl, nowImpl: () => 1_700_000_000_000 };
}

beforeEach(() => {
  storageStore.clear();
});

describe('kitsu backend', () => {
  it('is not connected initially', async () => {
    const kitsu = createKitsu({});
    expect(await kitsu.isConnected()).toBe(false);
  });

  describe('search', () => {
    it('searches for anime', async () => {
      const deps = makeDeps([
        jsonResponse(200, { data: [{ id: '123', attributes: { canonicalTitle: 'Test Anime' } }] }),
      ]);
      const kitsu = createKitsu({ ...deps });
      const results = await kitsu.search('test', 'anime');
      expect(deps.calls[0]?.url).toContain('filter%5Btext%5D=test');
      expect(results[0]?.title).toBe('Test Anime');
      expect(results[0]?.ids.kitsu).toBe('123');
    });
  });

  describe('scrobble', () => {
    it('rejects legacy token delivery without any PATCH', async () => {
      const deps = makeDeps([jsonResponse(200, { data: { id: '42' } })]);
      const kitsu = createKitsu({ ...deps });
      storageStore.set('backends:kitsu', { accessToken: 'at_1', expiresAt: Date.now() + 86400000 });
      await expect(kitsu.scrobble(makeEvent('anime', '42', 75, 12))).rejects.toMatchObject({
        status: 401,
      });
      expect(deps.calls).toHaveLength(0);
      expect(storageStore.has('backends:kitsu')).toBe(false);
    });

    it('throws HttpError(401) on auth failure and clears credentials', async () => {
      const deps = makeDeps([jsonResponse(401, {})]);
      const kitsu = createKitsu({ ...deps });
      storageStore.set('backends:kitsu', { accessToken: 'stale', expiresAt: Date.now() - 1000 });
      await expect(kitsu.scrobble(makeEvent('anime', '42', 75, 12))).rejects.toMatchObject({
        status: 401,
      });
      expect(storageStore.has('backends:kitsu')).toBe(false);
      expect(deps.calls).toHaveLength(0);
    });
  });
});

describe('DEF-022 Kitsu unsupported authorization boundary (contract-shape verification)', () => {
  it('does not treat a legacy password-grant token as a supported connection', async () => {
    const deps = makeDeps([]);
    storageStore.set('backends:kitsu', { accessToken: 'old', expiresAt: deps.nowImpl() + 10000 });
    expect(await createKitsu(deps).isConnected()).toBe(false);
    expect(deps.calls).toHaveLength(0);
  });

  it('never transmits a delivery with legacy credentials after the integration is disabled', async () => {
    const deps = makeDeps([jsonResponse(200, { data: { id: '42' } })]);
    storageStore.set('backends:kitsu', { accessToken: 'old', expiresAt: deps.nowImpl() + 10000 });
    const backend = createKitsu(deps);
    await expect(backend.scrobble(makeEvent('anime', '42', 1, 12))).rejects.toThrow();
    expect(deps.calls).toHaveLength(0);
  });
});
