import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDataConsent, consentCategories } from './data-consent';
import type { Backend, ScrobbleEvent } from '../types';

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
    const send = consentFetch('tracker', transport);
    await expect(send('https://example.com')).rejects.toBeInstanceOf(ConsentRequiredError);
    expect(transport).not.toHaveBeenCalled();
    await consent.request('tracker');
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
    const store: Record<string, unknown> = {
      queue: [event],
      history: [event],
      'backends:trakt': { accessToken: 'fixture-only' },
    };
    vi.stubEnv('BROWSER', 'firefox');
    vi.doMock('wxt/browser', () => ({
      browser: {
        permissions: api,
        storage: {
          local: {
            async get(key: string) {
              return structuredClone({ [key]: store[key] });
            },
            async set(values: Record<string, unknown>) {
              Object.assign(store, structuredClone(values));
            },
          },
        },
      },
    }));
    vi.resetModules();
    const { drain } = await import('./queue');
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
    expect(store.queue).toEqual([expect.objectContaining({ delivered: { trakt: 'ok' } })]);
    revoke();
    for (let i = 0; i < 8; i++) await drain(candidates, i * 300_000);
    expect(sendTracker).toHaveBeenCalledTimes(1);
    expect(sendWebhook).not.toHaveBeenCalled();
    expect(disconnect).not.toHaveBeenCalled();
    expect(store['backends:trakt']).toEqual({ accessToken: 'fixture-only' });
    expect(store.queue).toEqual([
      expect.objectContaining({ attempts: 0, status: 'queued', delivered: { trakt: 'ok' } }),
    ]);
    await consent.request('webhook');
    await drain(candidates);
    expect(sendTracker).toHaveBeenCalledTimes(1);
    expect(sendWebhook).toHaveBeenCalledTimes(1);
    expect(store.queue).toEqual([]);
  });
});
