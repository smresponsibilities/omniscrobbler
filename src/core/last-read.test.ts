import { beforeEach, describe, expect, it, vi } from 'vitest';

const { store } = vi.hoisted(() => ({
  store: new Map<string, unknown>(),
}));

vi.mock('wxt/browser', async () => ({
  browser: {
    storage: (await import('../test/fake-storage')).fakeStorage(store),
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
