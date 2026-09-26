import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createNeoDB } from './neodb';
import type { ScrobbleEvent } from '../types';

const storageStore = new Map<string, unknown>();

vi.mock('../core/storage', () => ({
  get: vi.fn(async (key: string) => storageStore.get(key) ?? undefined),
  set: vi.fn(async (key: string, value: unknown) => {
    storageStore.set(key, value);
  }),
}));

vi.mock('../core/queue', () => ({
  HttpError: class HttpError extends Error {
    constructor(
      public status: number,
      message: string,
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

function makeEvent(mediaId: string): ScrobbleEvent {
  return {
    id: `evt-${mediaId}`,
    state: {
      connectorId: 'generic',
      kind: 'movie',
      url: 'https://example.com',
      rawTitle: 'Test',
      progress: 1,
      paused: false,
      capturedAt: Date.now(),
    },
    status: 'queued',
    attempts: 0,
    delivered: {},
    createdAt: Date.now(),
    resolved: {
      kind: 'movie',
      title: 'Test Title',
      ids: { neodb: mediaId },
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

function makeDeps(responses: Array<Response | Error>) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  let step = 0;
  const fetchImpl = vi.fn(async (url: string | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    const next = responses[step];
    step += 1;
    if (next instanceof Error) throw next;
    return next;
  });
  return { calls, fetchImpl };
}

beforeEach(() => {
  storageStore.clear();
});

describe('neodb backend', () => {
  it('is not connected initially', async () => {
    const neodb = createNeoDB({});
    expect(await neodb.isConnected()).toBe(false);
  });

  describe('search', () => {
    it('searches against the connected instance', async () => {
      const deps = makeDeps([jsonResponse(200, { data: [{ id: '123', title: 'Test Movie' }] })]);
      const neodb = createNeoDB({ ...deps });
      storageStore.set('backends:neodb', {
        instanceUrl: 'https://custom.neodb',
        accessToken: 'token',
      });

      const results = await neodb.search('test', 'movie');
      expect(deps.calls[0].url).toContain('https://custom.neodb/api/catalog/search');
      expect(results[0].ids.neodb).toBe('https://custom.neodb|123');
    });
  });

  describe('scrobble', () => {
    it('sends POST to /api/me/shelf/mark', async () => {
      const deps = makeDeps([jsonResponse(200, {})]);
      const neodb = createNeoDB({ ...deps });
      storageStore.set('backends:neodb', {
        instanceUrl: 'https://custom.neodb',
        accessToken: 'token',
      });

      await neodb.scrobble(makeEvent('https://custom.neodb|123'));
      const call = deps.calls[0];
      expect(call.url).toBe('https://custom.neodb/api/me/shelf/mark');
      expect(call.init.method).toBe('POST');
      expect(JSON.parse(String(call.init.body)).item_id).toBe('123');
      expect(JSON.parse(String(call.init.body)).shelf_type).toBe('complete');
    });

    it('throws if trying to send an id from another instance', async () => {
      const deps = makeDeps([]);
      const neodb = createNeoDB({ ...deps });
      storageStore.set('backends:neodb', {
        instanceUrl: 'https://custom.neodb',
        accessToken: 'token',
      });

      await expect(neodb.scrobble(makeEvent('https://other.neodb|123'))).rejects.toThrow(
        /different NeoDB instance/,
      );
    });
  });
});
