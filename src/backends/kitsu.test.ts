import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createKitsu } from './kitsu';
import type { ScrobbleEvent } from '../types';

const storageStore = new Map<string, unknown>();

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

vi.mock('wxt/browser', () => ({
  browser: {
    storage: {
      local: {
        async remove(key: string) {
          storageStore.delete(key);
        },
      },
    },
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

/** The nth recorded call; a missing one is a test bug, so it throws instead of reading undefined. */
function callAt(calls: RecordedCall[], index: number): RecordedCall {
  const call = calls[index];
  if (!call) throw new Error(`expected a recorded call at index ${index}`);
  return call;
}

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
    it('sends PATCH to /edge/library-entries/{id} for anime', async () => {
      const deps = makeDeps([jsonResponse(200, { data: { id: '42' } })]);
      const kitsu = createKitsu({ ...deps });
      storageStore.set('backends:kitsu', { accessToken: 'at_1', expiresAt: Date.now() + 86400000 });
      await kitsu.scrobble(makeEvent('anime', '42', 75, 12));
      const call = callAt(deps.calls, 0);
      expect(call.url).toContain('/edge/library-entries/42');
      expect(call.init.method).toBe('PATCH');
      expect(JSON.parse(String(call.init.body)).data.attributes.progress).toBe(12);
    });

    it('throws HttpError(401) on auth failure and clears credentials', async () => {
      const deps = makeDeps([jsonResponse(401, {})]);
      const kitsu = createKitsu({ ...deps });
      storageStore.set('backends:kitsu', { accessToken: 'stale', expiresAt: Date.now() - 1000 });
      await expect(kitsu.scrobble(makeEvent('anime', '42', 75, 12))).rejects.toMatchObject({
        status: 401,
      });
      expect(storageStore.has('backends:kitsu')).toBe(false);
    });
  });
});
