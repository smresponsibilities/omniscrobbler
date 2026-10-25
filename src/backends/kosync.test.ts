import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createKOSync, KOSYNC_CONFIG_KEY } from './kosync';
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
    id: 'evt-reading-1',
    status: 'queued',
    attempts: 0,
    createdAt: 1700000000000,
    delivered: {},
    state: {
      connectorId: 'generic-reading',
      kind: 'novel',
      url: 'https://example.com/books/three-body-problem',
      rawTitle: 'The Three-Body Problem',
      chapter: 14,
      progress: 0.85,
      paused: false,
      capturedAt: 1700000000000,
    },
    ...overrides,
  };
}

describe('kosync backend', () => {
  beforeEach(() => {
    store.clear();
  });

  it('reports not connected when no config is stored, connected when complete', async () => {
    const backend = createKOSync();
    expect(await backend.isConnected()).toBe(false);

    store.set(KOSYNC_CONFIG_KEY, {
      url: 'https://sync.koreader.rocks',
      username: 'alice',
      userkey: 'secret123',
    });
    expect(await backend.isConnected()).toBe(true);
  });

  it('supports novel and manga with needsResolution false', () => {
    const backend = createKOSync();
    expect(backend.supports).toEqual(['novel', 'manga']);
    expect(backend.needsResolution).toBe(false);
  });

  it('sends PUT to /syncs/progress with auth headers and reading payload', async () => {
    store.set(KOSYNC_CONFIG_KEY, {
      url: 'https://sync.koreader.rocks',
      username: 'alice',
      userkey: 'secret123',
    });

    let capturedUrl: string | undefined;
    let capturedInit: RequestInit | undefined;

    const fetchMock = vi.fn().mockImplementation(async (url, init) => {
      capturedUrl = String(url);
      capturedInit = init;
      return {
        ok: true,
        status: 200,
        json: async () => ({ document: 'The Three-Body Problem', timestamp: 1700000000 }),
      };
    });

    const backend = createKOSync({ fetchImpl: fetchMock });
    await backend.scrobble(fakeEvent());

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(capturedUrl).toBe('https://sync.koreader.rocks/syncs/progress');
    expect(capturedInit?.method).toBe('PUT');

    const headers = capturedInit?.headers as Record<string, string>;
    expect(headers['x-auth-user']).toBe('alice');
    expect(headers['x-auth-key']).toBe('secret123');

    const body = JSON.parse(String(capturedInit?.body));
    expect(body.document).toBe('The Three-Body Problem');
    expect(body.percentage).toBe(0.85);
    expect(body.progress).toBe('Chapter 14');
    expect(body.device).toBe('content-scrobbler');
  });

  it('throws HttpError 401 on authentication failure', async () => {
    store.set(KOSYNC_CONFIG_KEY, {
      url: 'https://sync.koreader.rocks',
      username: 'alice',
      userkey: 'badkey',
    });

    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 401,
      statusText: 'Unauthorized',
      text: async () => 'Unauthorized',
    });

    const backend = createKOSync({ fetchImpl: fetchMock });
    await expect(backend.scrobble(fakeEvent())).rejects.toThrow('kosync returned 401');
  });

  it('clears credentials on disconnect', async () => {
    store.set(KOSYNC_CONFIG_KEY, {
      url: 'https://sync.koreader.rocks',
      username: 'alice',
      userkey: 'secret123',
    });
    const backend = createKOSync();
    await backend.disconnect();
    expect(store.has(KOSYNC_CONFIG_KEY)).toBe(false);
  });
});
