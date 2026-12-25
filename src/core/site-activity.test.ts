import { beforeEach, describe, expect, it, vi } from 'vitest';

const { store } = vi.hoisted(() => ({
  store: new Map<string, unknown>(),
}));

vi.mock('wxt/browser', async () => ({
  browser: {
    storage: (await import('../test/fake-storage')).fakeStorage(store),
  },
}));

import { lastSiteActivities, recordSiteActivity } from './site-activity';
const authorized = async () => true;

beforeEach(() => store.clear());

describe('recordSiteActivity', () => {
  it('stores one timestamp per origin pattern and overwrites on later reads', async () => {
    await recordSiteActivity('https://example.com/*', 1000, authorized);
    await recordSiteActivity('https://other.com/*', 2000, authorized);
    await recordSiteActivity('https://example.com/*', 3000, authorized);
    expect(await lastSiteActivities()).toEqual({
      'https://example.com/*': 3000,
      'https://other.com/*': 2000,
    });
  });

  it('returns an empty map when nothing has ever read', async () => {
    expect(await lastSiteActivities()).toEqual({});
  });
});

describe('DEF-026 last-read validity', () => {
  it('does not expose corrupt timestamps as successful reads', async () => {
    store.set('lastActivity:https://bad.example/*', Number.NaN);
    store.set('lastActivity:https://negative.example/*', -1);
    store.set('lastActivity:https://text.example/*', 'yesterday');
    store.set('lastActivity:https://good.example/*', 1000);
    expect(await lastSiteActivities()).toEqual({ 'https://good.example/*': 1000 });
  });

  it('does not trust old raw extractor-read stamps as accepted activity', async () => {
    store.set('lastRead:https://historical.example/*', 43_000);
    expect(await lastSiteActivities()).toEqual({});
  });

  it('requires final authorization and leaves a previously admitted stamp intact after revocation', async () => {
    const origin = 'https://example.com/*';
    expect(await recordSiteActivity(origin, 2000, authorized)).toBe(true);
    expect(await recordSiteActivity(origin, 4000, async () => false)).toBe(false);
    expect(await recordSiteActivity('https://example.com/path', 4000, authorized)).toBe(false);
    expect(await lastSiteActivities()).toEqual({ [origin]: 2000 });
  });

  it('does not replace a later successful timestamp with an older delayed read', async () => {
    const pattern = 'https://example.com/*';
    await recordSiteActivity(pattern, 2000, authorized);
    await recordSiteActivity(pattern, 1000, authorized);
    expect(await lastSiteActivities()).toEqual({ [pattern]: 2000 });
  });
});
