import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDataConsent, consentCategories } from './data-consent';
import type { Backend, ScrobbleEvent } from '../types';
import { fakeStorage } from '../test/fake-storage';

function setup(firefox = true) {
  let granted: string[] = [];
  const api = {
    getAll: vi.fn(async () => ({ data_collection: [...granted] })),
    contains: vi.fn(async ({ data_collection }: { data_collection: string[] }) =>
      data_collection.every((value) => granted.includes(value)),
    ),
    request: vi.fn(async ({ data_collection }: { data_collection: string[] }) => {
      granted = [...data_collection];
      return true;
    }),
  };
  return { api, consent: createDataConsent(firefox, api), revoke: () => (granted = []) };
}

describe('optional transmission consent', () => {
  it('does not send Firefox permission keys on Chromium', async () => {
    const { consent, api } = setup(false);
    expect(await consent.has('tracker')).toBe(true);
    expect(await consent.request('tracker')).toBe(true);
    expect(api.getAll).not.toHaveBeenCalled();
    expect(api.contains).not.toHaveBeenCalled();
    expect(api.request).not.toHaveBeenCalled();
  });

  it('requests synchronously within a gesture, without awaiting a capability probe', async () => {
    const { consent, api } = setup();
    const pending = consent.request('tracker');
    expect(api.request).toHaveBeenCalledWith({ data_collection: consentCategories('tracker') });
    expect(api.getAll).not.toHaveBeenCalled();
    expect(await pending).toBe(true);
  });

  it('fails closed before grant and after revocation', async () => {
    const { consent, revoke } = setup();
    expect(await consent.has('tracker')).toBe(false);
    expect(await consent.request('tracker')).toBe(true);
    expect(await consent.has('tracker')).toBe(true);
    revoke();
    expect(await consent.has('tracker')).toBe(false);
  });

  it('denial or unsupported Firefox never permits transmission', async () => {
    const { consent, api } = setup();
    api.request.mockResolvedValueOnce(false);
    expect(await consent.request('tracker')).toBe(false);
    api.getAll.mockRejectedValueOnce(new Error('unsupported'));
    expect(await consent.has('tracker')).toBe(false);
    api.request.mockRejectedValueOnce(new Error('unsupported'));
    expect(await consent.request('tracker')).toBe(false);
  });

  it('requires the categories of each actual payload', () => {
    expect(consentCategories('tracker')).toContain('authenticationInfo');
    expect(consentCategories('tracker')).not.toContain('browsingActivity');
    expect(consentCategories('llm')).toContain('websiteContent');
    expect(consentCategories('llm')).toContain('authenticationInfo');
    expect(consentCategories('webhook')).toContain('browsingActivity');
    expect(consentCategories('encrypted-history-import')).toEqual(['authenticationInfo']);
    expect(consentCategories('encrypted-history')).toEqual([
      'authenticationInfo',
      'websiteActivity',
      'websiteContent',
      'browsingActivity',
    ]);
  });
});

describe('guarded transport', () => {
  afterEach(() => {
    vi.doUnmock('wxt/browser');
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('checks actual permissions before each Firefox request', async () => {
    const { api, consent, revoke } = setup();
    vi.stubEnv('BROWSER', 'firefox');
    vi.doMock('wxt/browser', () => ({ browser: { permissions: api } }));
    vi.resetModules();
    const { consentFetch, ConsentRequiredError } = await import('./data-consent');
    const transport = vi.fn(async () => new Response('{}'));
    const send = consentFetch('encrypted-history', transport);
    await expect(send('https://example.com')).rejects.toBeInstanceOf(ConsentRequiredError);
    expect(transport).not.toHaveBeenCalled();
    await consent.request('tracker'); // Credential/media consent alone does not cover the source URL.
    await expect(send('https://example.com')).rejects.toBeInstanceOf(ConsentRequiredError);
    expect(transport).not.toHaveBeenCalled();
    await consent.request('encrypted-history');
    await send('https://example.com');
    expect(transport).toHaveBeenCalledTimes(1);
    revoke();
    await expect(send('https://example.com')).rejects.toBeInstanceOf(ConsentRequiredError);
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it('never calls the permissions API on a Chromium build', async () => {
    const { api } = setup(false);
    vi.stubEnv('BROWSER', 'chrome');
    vi.doMock('wxt/browser', () => ({ browser: { permissions: api } }));
    vi.resetModules();
    const { consentFetch } = await import('./data-consent');
    const transport = vi.fn(async () => new Response('{}'));
    await consentFetch('webhook', transport)('https://example.com');
    expect(transport).toHaveBeenCalledTimes(1);
    expect(api.getAll).not.toHaveBeenCalled();
    expect(api.contains).not.toHaveBeenCalled();
  });
});

describe('consent and persisted queue', () => {
  afterEach(() => {
    vi.doUnmock('wxt/browser');
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('holds revoked destinations without consuming attempts or repeating approved deliveries', async () => {
    const { api, consent, revoke } = setup();
    const event: ScrobbleEvent = {
      id: 'consent-test',
      state: {
        connectorId: 'generic-video',
        kind: 'movie',
        url: 'https://example.com/watch',
        rawTitle: 'Fixture',
        progress: 1,
        paused: false,
        capturedAt: 1,
      },
      createdAt: 1,
      status: 'queued',
      attempts: 0,
      delivered: {},
    };
    const store = new Map<string, unknown>([
      ['queue', [event]],
      ['history', [event]],
      ['backends:trakt', { accessToken: 'fixture-only' }],
    ]);
    vi.stubEnv('BROWSER', 'firefox');
    vi.doMock('wxt/browser', () => ({
      browser: {
        permissions: api,
        storage: fakeStorage(store),
      },
    }));
    vi.resetModules();
    const { drain, retryEvent } = await import('./queue');
    const { consentFetch } = await import('./data-consent');
    const sendTracker = vi.fn(async () => {});
    const sendWebhook = vi.fn(async () => {});
    const disconnect = vi.fn(async () => {});
    function backend(id: string, scrobble: Backend['scrobble']): Backend {
      return {
        id,
        supports: ['movie'],
        isConnected: async () => true,
        connect: async () => {},
        disconnect,
        search: async () => [],
        scrobble,
      };
    }
    const candidates = [backend('trakt', sendTracker), backend('webhook', sendWebhook)];
    await consent.request('tracker');
    await drain(candidates);
    expect(sendTracker).toHaveBeenCalledTimes(1);
    expect(sendWebhook).not.toHaveBeenCalled();
    expect(store.get('queue')).toEqual([expect.objectContaining({ delivered: { trakt: 'ok' } })]);
    revoke();
    for (let i = 0; i < 8; i++) await drain(candidates, i * 300_000);
    expect(sendTracker).toHaveBeenCalledTimes(1);
    expect(sendWebhook).not.toHaveBeenCalled();
    expect(disconnect).not.toHaveBeenCalled();
    expect(store.get('backends:trakt')).toEqual({ accessToken: 'fixture-only' });
    expect(store.get('queue')).toEqual([
      expect.objectContaining({ attempts: 0, status: 'queued', delivered: { trakt: 'ok' } }),
    ]);
    await consent.request('webhook');
    await drain(candidates);
    expect(sendTracker).toHaveBeenCalledTimes(1);
    expect(sendWebhook).toHaveBeenCalledTimes(1);
    expect(store.get('queue')).toEqual([]);

    // A later request can be denied after a previous mutation already reached the server.
    store.set('queue', [event]);
    store.set('history', [event]);
    await consent.request('webhook');
    const transport = vi.fn(async () => new Response('{}'));
    const guarded = consentFetch('webhook', transport);
    const multiRequest = backend('webhook', () =>
      guarded.withDelivery(async () => {
        await guarded('https://example.com/write', { method: 'POST' });
        revoke();
        await guarded('https://example.com/next', { method: 'POST' });
      }),
    );
    await drain([backend('trakt', sendTracker), multiRequest]);
    expect(transport).toHaveBeenCalledTimes(1);
    expect(store.get('queue')).toEqual([
      expect.objectContaining({ delivered: { trakt: 'ok', webhook: 'uncertain' } }),
    ]);
    expect(store.get('history')).toEqual([
      expect.objectContaining({ delivered: { trakt: 'ok', webhook: 'uncertain' } }),
    ]);
    expect(await retryEvent(event.id)).toBe(false);
    await consent.request('webhook');
    await drain([multiRequest]);
    expect(transport).toHaveBeenCalledTimes(1);

    // A guarded read-only preflight may be interrupted without a remote mutation.
    store.set('queue', [event]);
    store.set('history', [event]);
    await consent.request('webhook');
    const preflight = backend('webhook', () =>
      guarded.withDelivery(async () => {
        await guarded('https://example.com/read', { method: 'GET' });
        revoke();
        await guarded('https://example.com/write', { method: 'POST' });
      }),
    );
    await drain([preflight]);
    expect(store.get('queue')).toEqual([
      expect.objectContaining({ status: 'queued', attempts: 0, delivered: {} }),
    ]);
    expect(transport).toHaveBeenCalledTimes(2);
  });
});

describe('DEF-015 resolver fan-out with Firefox consent', () => {
  afterEach(() => {
    vi.doUnmock('wxt/browser');
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('skips MAL after revocation between searches and fills its ID after regrant', async () => {
    const { api, consent, revoke } = setup();
    const store = new Map<string, unknown>();
    vi.stubEnv('BROWSER', 'firefox');
    vi.doMock('wxt/browser', () => ({
      browser: { permissions: api, storage: fakeStorage(store) },
    }));
    vi.resetModules();
    const { resolveEvent } = await import('./resolver');
    const { consentFetch } = await import('./data-consent');
    const transport = vi.fn(async () => new Response('{}'));
    const send = consentFetch('tracker', transport);
    const a = vi.fn(async () => {
      await send('https://graphql.anilist.co');
      revoke();
      return [
        {
          kind: 'anime' as const,
          title: 'One Piece',
          year: 1999,
          ids: { anilist: 21 },
          confidence: 1,
          source: 'search' as const,
        },
      ];
    });
    const b = vi.fn(async () => {
      await send('https://api.myanimelist.net/v2/anime');
      return [
        {
          kind: 'anime' as const,
          title: 'One Piece',
          year: 1999,
          ids: { mal: 42 },
          confidence: 1,
          source: 'search' as const,
        },
      ];
    });
    function adapter(id: string, search: Backend['search']): Backend {
      return {
        id,
        supports: ['anime'],
        isConnected: async () => true,
        connect: async () => {},
        disconnect: async () => {},
        search,
        scrobble: async () => {},
      };
    }
    const candidates = [adapter('anilist', a), adapter('mal', b)];
    const entry: ScrobbleEvent = {
      id: 'consent-capture',
      state: {
        connectorId: 'fixture',
        kind: 'anime',
        rawTitle: 'One Piece',
        url: 'https://example.com/watch',
        progress: 1,
        paused: false,
        capturedAt: 1,
      },
      createdAt: 1,
      status: 'pending',
      attempts: 0,
      delivered: {},
    };
    await consent.request('tracker');
    expect((await resolveEvent(entry, { candidates })).resolved?.ids).toEqual({ anilist: 21 });
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).not.toHaveBeenCalled();
    expect(transport).toHaveBeenCalledTimes(1);
    await consent.request('tracker');
    expect((await resolveEvent(entry, { candidates })).resolved?.ids).toEqual({
      anilist: 21,
      mal: 42,
    });
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);
    expect(transport).toHaveBeenCalledTimes(2);
  });
});

describe('CS-096A bounded transport delivery classification', () => {
  afterEach(() => {
    vi.doUnmock('wxt/browser');
    vi.unstubAllEnvs();
    vi.resetModules();
    vi.useRealTimers();
  });

  it.each(['GET', 'POST', 'PATCH'] as const)(
    'classifies a real guard deadline for %s without blind replay of writes',
    async (method) => {
      vi.stubEnv('BROWSER', 'chrome');
      const event: ScrobbleEvent = {
        id: 'timeout-fixture',
        state: {
          connectorId: 'fixture',
          kind: 'movie',
          rawTitle: 'Fixture',
          url: 'https://example.com/watch',
          progress: 1,
          paused: false,
          capturedAt: 1,
        },
        status: 'queued',
        createdAt: 1,
        attempts: 0,
        delivered: {},
        destinationIds: ['fixture'],
      };
      const store = new Map<string, unknown>([
        ['queue', [event]],
        ['history', [event]],
      ]);
      vi.doMock('wxt/browser', () => ({ browser: { storage: fakeStorage(store) } }));
      vi.resetModules();
      const { drain, retryEvent } = await import('./queue');
      const { consentFetch } = await import('./data-consent');
      vi.useFakeTimers();
      const transport = vi.fn(
        (_url: string | URL, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), {
              once: true,
            });
          }),
      );
      const send = consentFetch('tracker', transport);
      const backend: Backend = {
        id: 'fixture',
        supports: ['movie'],
        isConnected: async () => true,
        connect: async () => {},
        disconnect: async () => {},
        search: async () => [],
        scrobble: () =>
          send.withDelivery(async () => {
            await send('https://example.com/fixture', { method });
          }),
      };
      const run = drain([backend], 100000);
      await vi.advanceTimersByTimeAsync(15001);
      await run;
      expect(transport).toHaveBeenCalledTimes(1);
      const row = (store.get('queue') as ScrobbleEvent[])[0]!;
      if (method === 'GET') {
        expect(row.delivered.fixture).toBeUndefined();
        expect(row.backendRetry?.fixture?.nextAttemptAt).toBeGreaterThan(100000);
      } else {
        expect(row.delivered.fixture).toBe('uncertain');
        expect(await retryEvent(event.id)).toBe(false);
        await drain([backend], 999999);
        expect(transport).toHaveBeenCalledTimes(1);
      }
    },
  );
});
