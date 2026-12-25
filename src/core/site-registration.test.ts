import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  registerContentScripts,
  unregisterContentScripts,
  getRegisteredContentScripts,
  getAllPermissions,
  executeScript,
  getTab,
  store,
} = vi.hoisted(() => ({
  registerContentScripts: vi.fn(async () => undefined),
  unregisterContentScripts: vi.fn(async () => undefined),
  getRegisteredContentScripts: vi.fn(async () => [{ id: '*://a.example/*' }]),
  getAllPermissions: vi.fn(async () => ({ origins: ['*://a.example/*', '*://b.example/*'] })),
  executeScript: vi.fn(async () => []),
  getTab: vi.fn(async (_tabId: number) => ({ url: '' })),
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
    tabs: { get: getTab },
    scripting: {
      executeScript,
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
  registerSites,
  authorizedRegisteredSites,
  siteRegistrationStatus,
  isTrackingAllowed,
  unregisterSite,
  recoverMangaDexReader,
} from './site-registration';

beforeEach(() => {
  store.clear();
  store.set('trackedSiteIntent', ['*://a.example/*', '*://b.example/*']);
  store.set('grants', ['*://a.example/*', '*://b.example/*']);
  registerContentScripts.mockClear();
  unregisterContentScripts.mockClear();
  getRegisteredContentScripts.mockClear();
  getAllPermissions.mockClear();
  executeScript.mockClear();
  getTab.mockReset();
});

describe('authorized MangaDex route recovery', () => {
  const href = 'https://mangadex.org/chapter/88c830d7-2892-45a5-9e8c-b26ce590d605';
  it('injects only after checking exact tab, current permission and explicit intent', async () => {
    const scope = '*://mangadex.org/*';
    store.set('trackedSiteIntent', [scope]);
    store.set('grants', [scope, 'https://mangadex.org/*']);
    getRegisteredContentScripts
      .mockResolvedValueOnce([{ id: scope }])
      .mockResolvedValueOnce([{ id: scope }]);
    getTab.mockResolvedValue({ url: href });
    await recoverMangaDexReader(12, href);
    expect(executeScript).toHaveBeenCalledExactlyOnceWith({
      target: { tabId: 12 },
      files: ['/content-scripts/scrobbler.js'],
    });
  });
  it('refuses no-intent, revoked, stale-tab, non-chapter and unrelated URLs', async () => {
    getTab.mockResolvedValue({ url: href });
    await recoverMangaDexReader(12, href);
    store.set('trackedSiteIntent', ['*://mangadex.org/*']);
    await recoverMangaDexReader(12, href);
    store.set('grants', ['https://mangadex.org/*']);
    getTab.mockResolvedValue({ url: 'https://mangadex.org/title/series' });
    await recoverMangaDexReader(12, href);
    await recoverMangaDexReader(12, 'https://mangadex.org/title/series');
    await recoverMangaDexReader(
      12,
      'https://example.org/chapter/88c830d7-2892-45a5-9e8c-b26ce590d605',
    );
    expect(executeScript).not.toHaveBeenCalled();
  });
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

  it('does not activate any newly selected site if one native registration fails', async () => {
    const original = ['*://a.example/*'];
    store.set('trackedSiteIntent', original);
    store.set('grants', ['*://a.example/*', '*://b.example/*', '*://c.example/*']);
    registerContentScripts.mockImplementationOnce(async () => {
      expect(store.get('trackedSiteIntent')).toEqual(original);
      expect(await isTrackingAllowed('https://b.example/watch')).toBe(false);
      return undefined;
    });
    registerContentScripts.mockRejectedValueOnce(new Error('native failure'));
    await expect(
      registerSites(['*://a.example/*', '*://b.example/*', '*://c.example/*']),
    ).rejects.toThrow('native failure');
    expect(store.get('trackedSiteIntent')).toEqual(original);
    expect(unregisterContentScripts).toHaveBeenCalledExactlyOnceWith({ ids: ['*://b.example/*'] });
  });

  it('rolls back a created registration if its permission vanishes in flight', async () => {
    store.set('trackedSiteIntent', ['*://a.example/*']);
    registerContentScripts.mockImplementationOnce(async () => {
      store.set('grants', ['*://a.example/*']);
      return undefined;
    });
    await expect(registerSite('*://b.example/*')).rejects.toThrow('Site permission not granted');
    expect(store.get('trackedSiteIntent')).toEqual(['*://a.example/*']);
    expect(unregisterContentScripts).toHaveBeenCalledWith({ ids: ['*://b.example/*'] });
  });

  it('separates repairable registrations from permission loss and incidental grants', async () => {
    store.set('trackedSiteIntent', ['*://a.example/*', '*://b.example/*', '*://lost.example/*']);
    store.set('grants', ['*://a.example/*', '*://b.example/*', '*://background.example/*']);
    getRegisteredContentScripts.mockResolvedValueOnce([{ id: '*://a.example/*' }]);
    expect(await siteRegistrationStatus()).toEqual({
      active: ['*://a.example/*'],
      needsRepair: ['*://b.example/*'],
    });
  });

  it('does not display permission plus an orphan registration as explicit tracking', async () => {
    store.set('trackedSiteIntent', ['*://a.example/*']);
    getRegisteredContentScripts.mockResolvedValueOnce([
      { id: '*://a.example/*' },
      { id: '*://b.example/*' },
    ]);
    expect(await authorizedRegisteredSites()).toEqual(['*://a.example/*']);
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

  it('prunes uncovered sessions even when the browser cannot remove its script', async () => {
    const removed = '*://a.example/*';
    store.set('sessions', {
      uncovered: { url: 'https://a.example/old' },
      covered: { url: 'https://other.example/current' },
    });
    store.set('trackedSiteIntent', [removed, '*://other.example/*']);
    getRegisteredContentScripts
      .mockResolvedValueOnce([{ id: removed }])
      .mockResolvedValueOnce([{ id: removed }]);
    unregisterContentScripts.mockRejectedValueOnce(new Error('native cleanup unavailable'));
    await expect(unregisterSite(removed)).rejects.toThrow('native cleanup unavailable');
    expect(store.get('trackedSiteIntent')).toEqual(['*://other.example/*']);
    expect(store.get('sessions')).toEqual({ covered: { url: 'https://other.example/current' } });
  });

  it('keeps sessions still covered by an overlapping explicit registration', async () => {
    const origin = 'https://watch.example/*';
    const wildcard = '*://*.watch.example/*';
    const playback = { current: { url: 'https://watch.example/current' } };
    store.set('trackedSiteIntent', [origin, wildcard]);
    store.set('sessions', playback);
    await unregisterSite(origin);
    expect(store.get('trackedSiteIntent')).toEqual([wildcard]);
    expect(store.get('sessions')).toEqual(playback);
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

  it('honors a revocation event even when browser permission has already returned', async () => {
    const revoked = 'https://a.example/*';
    const unrelated = 'https://b.example/*';
    store.set('trackedSiteIntent', [revoked, unrelated]);
    store.set('grants', [revoked, unrelated]);
    getRegisteredContentScripts.mockResolvedValueOnce([{ id: revoked }]);
    store.set('sessions', {
      a: { url: 'https://a.example/current' },
      b: { url: 'https://b.example/current' },
    });
    // Both API permission reads are already true; only the browser event identifies removal.
    const reconciling = reconcileSiteRegistrations([revoked]);
    expect(await isTrackingAllowed('https://a.example/current')).toBe(false);
    expect(await reconciling).toEqual({ total: 1, restored: [unrelated] });
    expect(store.get('trackedSiteIntent')).toEqual([unrelated]);
    expect(store.get('sessions')).toEqual({ b: { url: 'https://b.example/current' } });
    await reconcileSiteRegistrations();
    expect(await isTrackingAllowed('https://a.example/current')).toBe(false);
    getRegisteredContentScripts.mockResolvedValueOnce([{ id: unrelated }]);
    expect(await isTrackingAllowed('https://b.example/current')).toBe(true);
    expect(await sitesNeedingAccess()).toEqual([revoked]);
  });

  it('recovers another active origin even when an inert browser script cannot be removed', async () => {
    store.set('trackedSiteIntent', ['*://b.example/*']);
    getRegisteredContentScripts
      .mockResolvedValueOnce([{ id: '*://a.example/*' }])
      .mockResolvedValueOnce([{ id: '*://a.example/*' }]);
    unregisterContentScripts.mockRejectedValueOnce(new Error('native cleanup unavailable'));
    const result = await reconcileSiteRegistrations();
    expect(result).toEqual({ total: 1, restored: ['*://b.example/*'] });
    expect(await isTrackingAllowed('https://a.example/old')).toBe(false);
  });

  it('skips origins already registered and survives individual registration errors', async () => {
    store.set('trackedSiteIntent', ['*://a.example/*', '*://bad.example/*', '*://c.example/*']);
    store.set('grants', ['*://a.example/*', '*://bad.example/*', '*://c.example/*']);
    registerContentScripts.mockRejectedValueOnce(new Error('invalid pattern'));
    const result = await reconcileSiteRegistrations();
    expect(result.restored).toEqual(['*://c.example/*']);
  });
});
