import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  registerContentScripts,
  unregisterContentScripts,
  getRegisteredContentScripts,
  getAllPermissions,
  store,
} = vi.hoisted(() => ({
  registerContentScripts: vi.fn(async () => undefined),
  unregisterContentScripts: vi.fn(async () => undefined),
  getRegisteredContentScripts: vi.fn(async () => [{ id: '*://a.example/*' }]),
  getAllPermissions: vi.fn(async () => ({ origins: ['*://a.example/*', '*://b.example/*'] })),
  store: new Map<string, unknown>(),
}));

vi.mock('wxt/browser', async () => ({
  browser: {
    storage: (await import('../test/fake-storage')).fakeStorage(store),
    permissions: {
      contains: async ({ origins }: { origins: string[] }) =>
        origins.every(
          (origin) =>
            origin === '*://example.com/*' || (store.get('grants') as string[]).includes(origin),
        ),
      getAll: getAllPermissions,
    },
    scripting: {
      registerContentScripts,
      unregisterContentScripts,
      getRegisteredContentScripts,
    },
  },
}));

import {
  logRegisteredSites,
  reconcileSiteRegistrations,
  sitesNeedingAccess,
  registerSite,
  unregisterSite,
} from './site-registration';

beforeEach(() => {
  store.clear();
  store.set('trackedSiteIntent', ['*://a.example/*', '*://b.example/*']);
  store.set('grants', ['*://a.example/*', '*://b.example/*']);
  registerContentScripts.mockClear();
  unregisterContentScripts.mockClear();
  getRegisteredContentScripts.mockClear();
  getAllPermissions.mockClear();
});

describe('registerSite', () => {
  it('registers the scrobbler bundle for the granted origin pattern', async () => {
    await registerSite('*://example.com/*');
    expect(registerContentScripts).toHaveBeenCalledTimes(1);
    expect(registerContentScripts).toHaveBeenCalledWith([
      {
        id: '*://example.com/*',
        matches: ['*://example.com/*'],
        js: ['content-scripts/scrobbler.js'],
        runAt: 'document_idle',
        persistAcrossSessions: true,
      },
    ]);
  });
});

describe('unregisterSite', () => {
  it('removes the registration by the same id', async () => {
    getRegisteredContentScripts.mockResolvedValueOnce([{ id: '*://example.com/*' }]);
    await unregisterSite('*://example.com/*');
    expect(unregisterContentScripts).toHaveBeenCalledWith({
      ids: ['*://example.com/*'],
    });
  });
});

describe('logRegisteredSites', () => {
  it('logs how many origins are still registered at startup', async () => {
    const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    await logRegisteredSites();
    expect(getRegisteredContentScripts).toHaveBeenCalledTimes(1);
    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('1'));
    consoleSpy.mockRestore();
  });
});

describe('reconcileSiteRegistrations', () => {
  it('re-registers granted permissions missing from dynamic content scripts', async () => {
    const result = await reconcileSiteRegistrations();
    expect(result.restored).toEqual(['*://b.example/*']);
    expect(registerContentScripts).toHaveBeenCalledTimes(1);
    expect(registerContentScripts).toHaveBeenCalledWith([
      {
        id: '*://b.example/*',
        matches: ['*://b.example/*'],
        js: ['content-scripts/scrobbler.js'],
        runAt: 'document_idle',
        persistAcrossSessions: true,
      },
    ]);
  });

  it('records a lost grant for explicit recovery without registering it again', async () => {
    store.set('grants', ['*://a.example/*']);
    await reconcileSiteRegistrations();
    expect(await sitesNeedingAccess()).toEqual(['*://b.example/*']);
    expect(store.get('trackedSiteIntent')).toEqual(['*://a.example/*']);
    expect(registerContentScripts).not.toHaveBeenCalled();
    await unregisterSite('*://b.example/*');
    expect(await sitesNeedingAccess()).toEqual([]);
  });

  it('skips origins already registered and survives individual registration errors', async () => {
    store.set('trackedSiteIntent', ['*://a.example/*', '*://bad.example/*', '*://c.example/*']);
    store.set('grants', ['*://a.example/*', '*://bad.example/*', '*://c.example/*']);
    registerContentScripts.mockRejectedValueOnce(new Error('invalid pattern'));
    const result = await reconcileSiteRegistrations();
    expect(result.restored).toEqual(['*://c.example/*']);
  });
});
