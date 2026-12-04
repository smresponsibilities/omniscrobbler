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

describe('DEF-026 last-read validity', () => {
  it('does not expose corrupt timestamps as successful reads', async () => {
    store.set('lastRead:https://bad.example/*', Number.NaN);
    store.set('lastRead:https://negative.example/*', -1);
    store.set('lastRead:https://text.example/*', 'yesterday');
    store.set('lastRead:https://good.example/*', 1000);
    expect(await lastReads()).toEqual({ 'https://good.example/*': 1000 });
  });

  it('does not replace a later successful timestamp with an older delayed read', async () => {
    const pattern = 'https://example.com/*';
    await markLastRead(pattern, 2000);
    await markLastRead(pattern, 1000);
    expect(await lastReads()).toEqual({ [pattern]: 2000 });
  });
});
