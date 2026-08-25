import { beforeEach, describe, expect, it, vi } from 'vitest';

const { store } = vi.hoisted(() => ({
  store: new Map<string, unknown>(),
}));

vi.mock('wxt/browser', () => ({
  browser: {
    storage: {
      local: {
        async get(key: string | null) {
          if (key === null) {
            return Object.fromEntries(store);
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

import { lastReads, markLastRead } from './last-read';

beforeEach(() => store.clear());

describe('markLastRead', () => {
  it('stores one timestamp per origin pattern and overwrites on later reads', async () => {
    await markLastRead('https://example.com/*', 1000);
    await markLastRead('https://other.com/*', 2000);
    await markLastRead('https://example.com/*', 3000);
    expect(await lastReads()).toEqual({
      'https://example.com/*': 3000,
      'https://other.com/*': 2000,
    });
  });

  it('returns an empty map when nothing has ever read', async () => {
    expect(await lastReads()).toEqual({});
  });
});
