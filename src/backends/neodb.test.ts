import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createNeoDB } from './neodb';
import type { ScrobbleEvent } from '../types';

const { storageStore } = vi.hoisted(() => ({ storageStore: new Map<string, unknown>() }));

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
      const deps = makeDeps([
        jsonResponse(200, {
          data: [
            {
              id: 'https://custom.neodb/movie/4upSY7ttUqa5kjvcnXflWt',
              uuid: '4upSY7ttUqa5kjvcnXflWt',
              title: 'Test Movie',
            },
          ],
        }),
      ]);
      const neodb = createNeoDB({ ...deps });
      storageStore.set('backends:neodb', {
        instanceUrl: 'https://custom.neodb',
        accessToken: 'token',
      });

      const results = await neodb.search('test', 'movie');
      expect(deps.calls[0]?.url).toContain('https://custom.neodb/api/catalog/search');
      expect(results[0]?.ids.neodb).toBe('https://custom.neodb|4upSY7ttUqa5kjvcnXflWt');
    });
  });

  describe('scrobble', () => {
    it('reads then posts to item-addressed shelf with private visibility', async () => {
      const deps = makeDeps([jsonResponse(404, {}), jsonResponse(200, {})]);
      const neodb = createNeoDB({ ...deps });
      storageStore.set('backends:neodb', {
        instanceUrl: 'https://custom.neodb',
        accessToken: 'token',
      });

      await neodb.scrobble(makeEvent('https://custom.neodb|4upSY7ttUqa5kjvcnXflWt'));
      const call = callAt(deps.calls, 1);
      expect(deps.calls).toHaveLength(2);
      expect(callAt(deps.calls, 0).init.method ?? 'GET').toBe('GET');
      expect(call.url).toBe('https://custom.neodb/api/me/shelf/item/4upSY7ttUqa5kjvcnXflWt');
      expect(call.init.method).toBe('POST');
      expect(JSON.parse(String(call.init.body)).visibility).toBe(2);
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

describe('DEF-022 NeoDB contract-shape verification (mocked transport)', () => {
  it('uses item-addressed shelf writes and preserves existing metadata and visibility', async () => {
    const id = '4upSY7ttUqa5kjvcnXflWt';
    storageStore.set('backends:neodb', {
      instanceUrl: 'https://CUSTOM.neodb/',
      accessToken: 'fixture',
    });
    const deps = makeDeps([
      jsonResponse(200, {
        shelf_type: 'progress',
        visibility: 2,
        rating_grade: 8,
        comment_text: 'Keep',
        tags: ['Keep'],
      }),
      jsonResponse(200, { message: 'OK' }),
    ]);
    await createNeoDB(deps).scrobble(makeEvent('https://custom.neodb|' + id));
    expect(deps.calls).toHaveLength(2);
    const read = callAt(deps.calls, 0);
    const write = callAt(deps.calls, 1);
    expect(read.url).toBe('https://custom.neodb/api/me/shelf/item/' + id);
    expect(read.init.method ?? 'GET').toBe('GET');
    expect(write.url).toBe(read.url);
    expect(write.init.method).toBe('POST');
    expect(JSON.parse(String(write.init.body))).toMatchObject({
      shelf_type: 'complete',
      visibility: 2,
      rating_grade: 8,
      comment_text: 'Keep',
      tags: ['Keep'],
    });
  });

  it('does not execute the insecure OOB code exchange when PKCE is unverified', async () => {
    const deps = makeDeps([
      jsonResponse(200, { client_id: 'fixture', client_secret: 'fixture' }),
      jsonResponse(200, { access_token: 'fixture' }),
    ]);
    await expect(
      createNeoDB(deps).exchangeCode('https://custom.neodb/', 'legacy-code'),
    ).rejects.toThrow();
    expect(deps.calls).toHaveLength(0);
    expect(storageStore.has('backends:neodb')).toBe(false);
  });
});

it('DEF-022 routes reading position to the separate NeoDB progress endpoint', async () => {
  const uuid = '4upSY7ttUqa5kjvcnXflWt';
  storageStore.set('backends:neodb', {
    instanceUrl: 'https://custom.neodb',
    accessToken: 'fixture',
  });
  const deps = makeDeps([jsonResponse(404, {}), jsonResponse(200, {}), jsonResponse(200, {})]);
  const event = makeEvent('https://custom.neodb|' + uuid);
  event.state.kind = 'novel';
  event.state.chapter = 4;
  event.state.progress = 1;
  await createNeoDB(deps).scrobble(event);
  expect(deps.calls).toHaveLength(3);
  const shelf = callAt(deps.calls, 1);
  expect(JSON.parse(String(shelf.init.body))).toMatchObject({
    shelf_type: 'progress',
    visibility: 2,
  });
  const progress = callAt(deps.calls, 2);
  expect(progress.url).toBe(shelf.url + '/progress');
  expect(progress.init.method).toBe('POST');
  expect(JSON.parse(String(progress.init.body))).toEqual({ type: 'chapter', value: '4' });
});

describe('NeoDB rejected-token recovery', () => {
  const uuid = '4upSY7ttUqa5kjvcnXflWt';
  const instanceUrl = 'https://custom.neodb';

  beforeEach(() => {
    storageStore.clear();
  });

  it('clears stored credentials after a rejected shelf read', async () => {
    storageStore.set('backends:neodb', { instanceUrl, accessToken: 'fixture' });
    const deps = makeDeps([jsonResponse(401, {})]);
    await expect(
      createNeoDB(deps).scrobble(makeEvent(instanceUrl + '|' + uuid)),
    ).rejects.toMatchObject({ status: 401 });
    expect(storageStore.has('backends:neodb')).toBe(false);
  });

  it('keeps a newer connection generation when a late 401 has the same token', async () => {
    storageStore.set('backends:neodb', { instanceUrl, accessToken: 'fixture' });
    const backend = createNeoDB({
      fetchImpl: vi.fn(async () => {
        storageStore.set('backends:neodb', {
          instanceUrl,
          accessToken: 'fixture',
          accountId: 'new-generation',
        });
        return jsonResponse(401, {});
      }),
    });
    await expect(backend.scrobble(makeEvent(instanceUrl + '|' + uuid))).rejects.toMatchObject({
      status: 401,
    });
    expect(storageStore.get('backends:neodb')).toMatchObject({ accountId: 'new-generation' });
  });
});
