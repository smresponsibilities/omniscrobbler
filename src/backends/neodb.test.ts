import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createNeoDB } from './neodb';
import type { ScrobbleEvent } from '../types';

const { storageStore } = vi.hoisted(() => ({ storageStore: new Map<string, unknown>() }));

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

vi.mock('wxt/browser', async () => ({
  browser: {
    storage: (await import('../test/fake-storage')).fakeStorage(storageStore),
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
      expect(deps.calls[0]?.url).toContain('https://custom.neodb/api/catalog/search');
      expect(results[0]?.ids.neodb).toBe('https://custom.neodb|123');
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
      const call = callAt(deps.calls, 0);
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

it('rejects unsafe legacy NeoDB endpoints before every request', async () => {
  const deps = makeDeps([]);
  const backend = createNeoDB(deps);
  const instanceUrl = 'http://169.254.169.254';
  storageStore.set('backends:neodb', { instanceUrl, accessToken: 'fixture' });
  await expect(backend.search('test', 'movie')).rejects.toThrow();
  await expect(backend.scrobble(makeEvent(instanceUrl + '|123'))).rejects.toThrow();
  await expect(backend.exchangeCode(instanceUrl, 'fixture')).rejects.toThrow();
  expect(deps.calls).toHaveLength(0);
});
