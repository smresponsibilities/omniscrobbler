import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  registerContentScripts,
  unregisterContentScripts,
  getRegisteredContentScripts,
  getAllPermissions,
  executeScript,
  getTab,
  queryTabs,
  store,
  currentScript,
} = vi.hoisted(() => {
  const currentScript = (
    id: string,
    shape: {
      matches?: string[];
      js?: string[];
      css?: string[];
      excludeMatches?: string[];
      allFrames?: boolean;
      persistAcrossSessions?: boolean;
      world?: string;
      runAt?: string;
      matchOriginAsFallback?: boolean;
    } = {},
  ) => ({
    id,
    matches: [id],
    js: ['content-scripts/scrobbler.js'],
    ...shape,
  });
  return {
    registerContentScripts: vi.fn(async () => undefined),
    unregisterContentScripts: vi.fn(async () => undefined),
    getRegisteredContentScripts: vi.fn(async () => [currentScript('*://a.example/*')]),
    getAllPermissions: vi.fn(async () => ({ origins: ['*://a.example/*', '*://b.example/*'] })),
    executeScript: vi.fn(async (): Promise<{ frameId: number; error?: unknown }[]> => []),
    getTab: vi.fn(
      async (
        _tabId: number,
      ): Promise<{
        url: string;
        status?: string;
        discarded?: boolean;
        incognito?: boolean;
        pendingUrl?: string;
      }> => ({ url: '' }),
    ),
    queryTabs: vi.fn(
      async (_input: { url: string[] }): Promise<{ id?: number; url?: string }[]> => [],
    ),
    store: new Map<string, unknown>(),
    currentScript,
  };
});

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
    tabs: { get: getTab, query: queryTabs },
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
  forgetLostSiteAccess,
  reconcileSiteRegistrations,
  sitesNeedingAccess,
  registerSite,
  registerSites,
  authorizedRegisteredSites,
  siteRegistrationStatus,
  isTrackingAllowed,
  unregisterSite,
  recoverMangaDexReader,
  restoreOpenSiteDocuments,
} from './site-registration';

beforeEach(() => {
  store.clear();
  store.set('trackedSiteIntent', ['*://a.example/*', '*://b.example/*']);
  store.set('grants', ['*://a.example/*', '*://b.example/*']);
  registerContentScripts.mockClear();
  unregisterContentScripts.mockClear();
  getRegisteredContentScripts.mockReset().mockResolvedValue([currentScript('*://a.example/*')]);
  getAllPermissions.mockClear();
  executeScript.mockReset().mockResolvedValue([]);
  getTab.mockReset();
  queryTabs.mockReset().mockResolvedValue([]);
});

describe('recover already open documents after extension replacement', () => {
  const scope = 'https://a.example/*';
  const href = 'https://a.example/watch';
  const other = 'https://b.example/watch';
  beforeEach(() => {
    store.set('trackedSiteIntent', [scope]);
    store.set('grants', [scope, 'https://b.example/*']);
    getRegisteredContentScripts.mockResolvedValue([currentScript(scope)]);
    queryTabs.mockResolvedValue([
      { id: 1, url: href },
      { id: 2, url: href },
      { id: 3, url: href },
      { id: 4, url: href },
      { id: 5, url: href },
      { id: 6, url: href },
      { id: 7, url: other },
      { id: 8, url: 'https://secret@a.example/watch' },
    ]);
    getTab.mockImplementation(async (id) => ({
      url: id === 2 ? other : href,
      ...(id === 3 ? { pendingUrl: other } : {}),
      ...(id === 4 ? { discarded: true } : {}),
      ...(id === 5 ? { incognito: true } : {}),
      ...(id === 6 ? { status: 'loading' } : {}),
    }));
  });

  it('reattaches only the unchanged approved top frame, never querying a blanket scope', async () => {
    await restoreOpenSiteDocuments([scope, scope, '<all_urls>']);
    expect(queryTabs).toHaveBeenCalledExactlyOnceWith({ url: [scope] });
    expect(executeScript).toHaveBeenCalledExactlyOnceWith({
      target: { tabId: 1 },
      files: ['/content-scripts/scrobbler.js'],
    });
    expect(registerContentScripts).not.toHaveBeenCalled();
  });

  it('recovers a newly permitted already-open tab after the scoped query first returns nothing', async () => {
    queryTabs.mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: 1, url: href }]);
    await restoreOpenSiteDocuments([scope]);
    expect(queryTabs.mock.calls).toEqual([[{ url: [scope] }], [{ url: [scope] }]]);
    expect(executeScript).toHaveBeenCalledExactlyOnceWith({
      target: { tabId: 1 },
      files: ['/content-scripts/scrobbler.js'],
    });
  });

  it('never retries outside the original scoped query or injects after a revoke', async () => {
    queryTabs.mockResolvedValueOnce([]).mockImplementationOnce(async () => {
      store.set('grants', []);
      return [
        { id: 1, url: href },
        { id: 7, url: other },
      ];
    });
    await restoreOpenSiteDocuments([scope]);
    expect(queryTabs.mock.calls).toEqual([[{ url: [scope] }], [{ url: [scope] }]]);
    expect(executeScript).not.toHaveBeenCalled();
  });

  it('abandons a scheduled zero-match recheck if the original grant disappears', async () => {
    queryTabs.mockImplementationOnce(async () => {
      store.set('grants', []);
      return [];
    });
    await restoreOpenSiteDocuments([scope]);
    expect(queryTabs).toHaveBeenCalledExactlyOnceWith({ url: [scope] });
    expect(executeScript).not.toHaveBeenCalled();
  });

  it('outputs only fixed native result and rejection categories, never raw errors or URLs', async () => {
    queryTabs.mockResolvedValue([{ id: 1, url: href }]);
    executeScript
      .mockRejectedValueOnce(new Error('Missing host permission for private.example/token=secret'))
      .mockResolvedValueOnce([{ frameId: 0, error: 'private.example/token=secret' }])
      .mockResolvedValueOnce([{ frameId: 0 }])
      .mockRejectedValueOnce(new Error('unexpected raw path /secret'))
      .mockResolvedValueOnce([]);
    const diagnostics = vi.fn<(event: CustomEvent<string>) => void>();
    vi.stubGlobal('document', { dispatchEvent: diagnostics });
    vi.stubGlobal('location', new URL('moz-extension://loopback-fixture/options.html'));
    try {
      for (let i = 0; i < 5; i++) await restoreOpenSiteDocuments([scope]);
      const outcomes = diagnostics.mock.calls.map(([event]) => event.detail);
      expect(outcomes.filter((item) => /^injection-(?!attempt)/.test(item))).toEqual([
        'injection-host-permission',
        'injection-result-error',
        'injection-resolved',
        'injection-rejected',
        'injection-empty-result',
      ]);
      expect(outcomes.join(' ')).not.toMatch(/secret|\.example/);
      expect(queryTabs).toHaveBeenCalledTimes(5);
      vi.stubGlobal('location', new URL('https://unrelated.example/options.html'));
      diagnostics.mockClear();
      await restoreOpenSiteDocuments([scope]);
      expect(diagnostics).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('does not reattach when browser consent changes while reading the current tab', async () => {
    getTab.mockImplementation(async () => {
      store.set('grants', []);
      return { url: href };
    });
    await restoreOpenSiteDocuments([scope]);
    expect(executeScript).not.toHaveBeenCalled();
  });
});

describe('authorized MangaDex route recovery', () => {
  const href = 'https://mangadex.org/chapter/88c830d7-2892-45a5-9e8c-b26ce590d605';
  it('injects only after checking exact tab, current permission and explicit intent', async () => {
    const scope = '*://mangadex.org/*';
    store.set('trackedSiteIntent', [scope]);
    store.set('grants', [scope, 'https://mangadex.org/*']);
    getRegisteredContentScripts
      .mockResolvedValueOnce([currentScript(scope)])
      .mockResolvedValueOnce([currentScript(scope)]);
    getTab.mockResolvedValue({ url: href });
    await recoverMangaDexReader(12, href);
    expect(executeScript).toHaveBeenCalledExactlyOnceWith({
      target: { tabId: 12 },
      files: ['/content-scripts/scrobbler.js'],
    });
  });
  it('never injects recovery into a private tab even when the same URL is allowed', async () => {
    const scope = '*://mangadex.org/*';
    store.set('trackedSiteIntent', [scope]);
    store.set('grants', [scope, 'https://mangadex.org/*']);
    getRegisteredContentScripts.mockResolvedValue([currentScript(scope)]);
    getTab.mockResolvedValue({ url: href, incognito: true });
    await recoverMangaDexReader(12, href);
    expect(executeScript).not.toHaveBeenCalled();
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
    getRegisteredContentScripts.mockResolvedValueOnce([currentScript('*://a.example/*')]);
    expect(await siteRegistrationStatus()).toEqual({
      active: ['*://a.example/*'],
      needsRepair: ['*://b.example/*'],
    });
  });

  it.each([
    { excludeMatches: ['https://a.example/*'] },
    { matches: ['https://a.example/*', 'https://b.example/*'] },
    { matches: ['https://b.example/*'] },
    { js: ['content-scripts/legacy.js'] },
    { css: ['legacy.css'] },
    { allFrames: true },
    { matchOriginAsFallback: true },
    { persistAcrossSessions: false },
    { runAt: 'document_start' },
    { world: 'MAIN' },
  ])('does not authorize same-ID dynamic registration drift: %j', async (shape) => {
    const origin = 'https://a.example/*';
    store.set('trackedSiteIntent', [origin]);
    store.set('grants', [origin]);
    getRegisteredContentScripts
      .mockResolvedValueOnce([currentScript(origin, shape)])
      .mockResolvedValueOnce([currentScript(origin, shape)]);
    expect(await siteRegistrationStatus()).toEqual({ active: [], needsRepair: [origin] });
    expect(await isTrackingAllowed('https://a.example/watch')).toBe(false);
  });

  it('accepts an exact script with native defaults and a root-relative bundle path', async () => {
    const origin = 'https://a.example/*';
    store.set('trackedSiteIntent', [origin]);
    store.set('grants', [origin]);
    getRegisteredContentScripts.mockResolvedValueOnce([
      currentScript(origin, { js: ['/content-scripts/scrobbler.js'] }),
    ]);
    expect(await isTrackingAllowed('https://a.example/watch')).toBe(true);
  });

  it('replaces a mismatched browser definition, prunes only uncovered sessions, and preserves exact peer scripts', async () => {
    const wrong = 'https://a.example/*';
    const correct = 'https://b.example/*';
    store.set('trackedSiteIntent', [wrong, correct]);
    store.set('grants', [wrong, correct]);
    store.set('sessions', {
      old: { url: 'https://a.example/video' },
      keep: { url: 'https://b.example/video' },
    });
    getRegisteredContentScripts.mockResolvedValueOnce([
      currentScript(wrong, { excludeMatches: [wrong] }),
      currentScript(correct),
    ]);
    expect(await reconcileSiteRegistrations()).toEqual({ total: 2, restored: [wrong] });
    expect(unregisterContentScripts).toHaveBeenCalledExactlyOnceWith({ ids: [wrong] });
    expect(registerContentScripts).toHaveBeenCalledExactlyOnceWith([
      {
        id: wrong,
        matches: [wrong],
        js: ['content-scripts/scrobbler.js'],
        runAt: 'document_idle',
        persistAcrossSessions: true,
      },
    ]);
    expect(store.get('trackedSiteIntent')).toEqual([wrong, correct]);
    expect(store.get('sessions')).toEqual({ keep: { url: 'https://b.example/video' } });
  });

  it('leaves bad native metadata disabled rather than stacking a replacement or dropping intent on removal failure', async () => {
    const wrong = 'https://a.example/*';
    const definition = currentScript(wrong, { excludeMatches: [wrong] });
    store.set('trackedSiteIntent', [wrong]);
    store.set('grants', [wrong]);
    getRegisteredContentScripts
      .mockResolvedValueOnce([definition])
      .mockResolvedValueOnce([definition]);
    unregisterContentScripts.mockRejectedValueOnce(new Error('cannot replace registration'));
    expect(await reconcileSiteRegistrations()).toEqual({ total: 0, restored: [] });
    expect(registerContentScripts).not.toHaveBeenCalled();
    expect(store.get('trackedSiteIntent')).toEqual([wrong]);
  });

  it('does not display permission plus an orphan registration as explicit tracking', async () => {
    store.set('trackedSiteIntent', ['*://a.example/*']);
    getRegisteredContentScripts.mockResolvedValueOnce([
      currentScript('*://a.example/*'),
      currentScript('*://b.example/*'),
    ]);
    expect(await authorizedRegisteredSites()).toEqual(['*://a.example/*']);
  });
});

describe('unregisterSite', () => {
  it('removes the registration by the same id', async () => {
    getRegisteredContentScripts.mockResolvedValueOnce([currentScript('*://example.com/*')]);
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
      .mockResolvedValueOnce([currentScript(removed)])
      .mockResolvedValueOnce([currentScript(removed)]);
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

describe('lost-access reminders', () => {
  it('forgets only one recovery hint and leaves independent permission, registrations, and History alone', async () => {
    const regained = 'https://a.example/*';
    const other = 'https://b.example/*';
    const history = [{ id: 'protected-local-record' }];
    store.set('siteAccessRecovery', [regained, other]);
    store.set('trackedSiteIntent', [other]);
    store.set('grants', [regained, other]);
    store.set('history', history);
    await forgetLostSiteAccess('https://a.example/');
    await forgetLostSiteAccess(regained);
    expect(await sitesNeedingAccess()).toEqual([other]);
    expect(store.get('trackedSiteIntent')).toEqual([other]);
    expect(store.get('grants')).toEqual([regained, other]);
    expect(store.get('history')).toEqual(history);
    expect(getRegisteredContentScripts).not.toHaveBeenCalled();
    expect(unregisterContentScripts).not.toHaveBeenCalled();
    expect(registerContentScripts).not.toHaveBeenCalled();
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
    getRegisteredContentScripts.mockResolvedValueOnce([currentScript(revoked)]);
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
    getRegisteredContentScripts.mockResolvedValueOnce([currentScript(unrelated)]);
    expect(await isTrackingAllowed('https://b.example/current')).toBe(true);
    expect(await sitesNeedingAccess()).toEqual([revoked]);
  });

  it('recovers another active origin even when an inert browser script cannot be removed', async () => {
    store.set('trackedSiteIntent', ['*://b.example/*']);
    getRegisteredContentScripts
      .mockResolvedValueOnce([currentScript('*://a.example/*')])
      .mockResolvedValueOnce([currentScript('*://a.example/*')]);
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

describe('exact audio fallback consent', () => {
  const origin = 'https://a.example';
  const scope = origin + '/*';
  const other = 'https://b.example/*';
  const base = { kind: 'audio-fallback', origin, path: '/episode' };
  const otherFallback = { ...base, origin: 'https://b.example' };
  const custom = { ...base, kind: 'audio' };

  beforeEach(() => {
    store.set('trackedSiteIntent', [scope, other]);
    store.set('grants', [scope, other]);
    getRegisteredContentScripts.mockResolvedValue([currentScript(scope), currentScript(other)]);
  });

  it('does not infer explicit fallback access from an incidental wildcard registration', async () => {
    store.set('trackedSiteIntent', ['*://a.example/*']);
    store.set('grants', ['*://a.example/*', scope]);
    getRegisteredContentScripts.mockResolvedValue([currentScript('*://a.example/*')]);
    expect(await isTrackingAllowed(origin + '/episode')).toBe(true);
    expect(await isTrackingAllowed(origin + '/episode', true)).toBe(false);
  });

  it('clears the exact fallback at native revoke, without touching another origin or Journal', async () => {
    store.set('custom-video:v1', [base, otherFallback]);
    store.set('longform:v1', [{ id: 'kept-observation' }]);
    store.set('grants', [other]);
    await reconcileSiteRegistrations([scope]);
    getRegisteredContentScripts.mockResolvedValue([currentScript(other)]);
    expect(store.get('custom-video:v1')).toEqual([otherFallback]);
    expect(store.get('longform:v1')).toEqual([{ id: 'kept-observation' }]);
    expect(await isTrackingAllowed(origin + '/episode', true)).toBe(false);

    // Chrome may restore the native grant without displaying a prompt. That alone
    // must not add tracking intent, restore the script, or resurrect the rule.
    store.set('grants', [scope, other]);
    expect(await reconcileSiteRegistrations()).toEqual({ restored: [], total: 1 });
    expect(store.get('trackedSiteIntent')).toEqual([other]);
    expect(registerContentScripts).not.toHaveBeenCalled();
    expect(await isTrackingAllowed(origin + '/episode', true)).toBe(false);
    expect(store.get('custom-video:v1')).toEqual([otherFallback]);

    const restored = currentScript(scope, { persistAcrossSessions: true, runAt: 'document_idle' });
    registerContentScripts.mockImplementationOnce(async () => {
      getRegisteredContentScripts.mockResolvedValue([currentScript(other), restored]);
    });
    await registerSite(scope);
    expect(registerContentScripts).toHaveBeenCalledExactlyOnceWith([restored]);
    expect(store.get('custom-video:v1')).toEqual([otherFallback]);
    expect(await isTrackingAllowed(origin + '/episode', true)).toBe(true);
    expect(store.get('longform:v1')).toEqual([{ id: 'kept-observation' }]);
  });

  it('clears missing grants at worker startup and preserves other custom rules on manual reset', async () => {
    store.set('custom-video:v1', [base, otherFallback]);
    store.set('grants', [other]);
    await reconcileSiteRegistrations();
    expect(store.get('custom-video:v1')).toEqual([otherFallback]);
    store.set('custom-video:v1', [custom, otherFallback]);
    await unregisterSite(scope);
    expect(store.get('custom-video:v1')).toEqual([custom, otherFallback]);
    await unregisterSite(other);
    expect(store.get('custom-video:v1')).toEqual([custom]);
  });
});
