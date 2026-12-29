import { beforeEach, describe, expect, it, vi } from 'vitest';
import { browser } from 'wxt/browser';

const { registered, granted, registerCalls, unregisterCalls, executeCalls, openTabs, store } =
  vi.hoisted(() => ({
    registered: new Set<string>(),
    granted: new Set<string>(),
    registerCalls: [] as string[],
    unregisterCalls: [] as string[],
    executeCalls: [] as Array<{ tabId: number; files: string[] }>,
    openTabs: [] as Array<{ id?: number; url?: string }>,
    store: new Map<string, unknown>(),
  }));

vi.mock('wxt/browser', async () => ({
  browser: {
    storage: (await import('../test/fake-storage')).fakeStorage(store),
    tabs: {
      async get(id: number) {
        return openTabs.find((tab) => tab.id === id);
      },
      async query(queryInfo: { url?: string | string[] }) {
        const patterns = Array.isArray(queryInfo.url)
          ? queryInfo.url
          : queryInfo.url
            ? [queryInfo.url]
            : [];
        if (patterns.length === 0) return openTabs;
        return openTabs.filter((tab) =>
          patterns.some((p) => {
            const prefix = p.replace(/\*$/, '');
            return tab.url?.startsWith(prefix) || p.includes('*.example.com');
          }),
        );
      },
    },
    permissions: {
      async contains(req: { origins: string[] }) {
        const { matchesSite } = await import('./site-pattern');
        return req.origins.every(
          (origin) =>
            granted.has(origin) ||
            (/^https?:\/\/[^*]+\/\*$/.test(origin) &&
              [...granted].some((pattern) => matchesSite(pattern, origin.slice(0, -1)))),
        );
      },
      async getAll() {
        return { origins: [...granted] };
      },
      async request(req: { origins?: string[] }) {
        let ok = true;
        for (const origin of req.origins ?? []) {
          if (origin.includes('denied.') || /:\/\/[^/]+\/[^*]/.test(origin)) {
            ok = false;
          } else {
            granted.add(origin);
          }
        }
        return ok;
      },
      async remove(req: { origins?: string[] }) {
        for (const origin of req.origins ?? []) granted.delete(origin);
      },
    },
    scripting: {
      async registerContentScripts(scripts: Array<{ id: string; matches: string[] }>) {
        for (const script of scripts) {
          registerCalls.push(script.id);
          registered.add(script.id);
        }
      },
      async unregisterContentScripts(opts: { ids: string[] }) {
        for (const id of opts.ids) {
          unregisterCalls.push(id);
          registered.delete(id);
        }
      },
      async getRegisteredContentScripts() {
        return [...registered].map((id) => ({
          id,
          matches: [id],
          js: ['content-scripts/scrobbler.js'],
        }));
      },
      async executeScript(opts: { target: { tabId: number }; files: string[] }) {
        executeCalls.push({ tabId: opts.target.tabId, files: opts.files });
      },
    },
  },
}));

import { SITE_CATALOG } from './site-catalog';
import { isTrackingAllowed, reconcileSiteRegistrations, registerSite } from './site-registration';
import {
  buildGrantBannerPattern,
  disableSite,
  enableSite,
  enableSites,
  listGrantedSites,
  normalizeCustomSitePattern,
  originPattern,
  permissionPattern,
} from './site-toggle';

beforeEach(() => {
  registered.clear();
  granted.clear();
  registerCalls.length = 0;
  unregisterCalls.length = 0;
  executeCalls.length = 0;
  openTabs.length = 0;
  store.clear();
});

describe('originPattern', () => {
  it('reduces a full url to protocol, host and wildcard path', () => {
    expect(originPattern('https://www.netflix.com/watch/123?t=4')).toBe(
      'https://www.netflix.com/*',
    );
    expect(originPattern('http://localhost:5173/read/x')).toBe('http://localhost/*');
  });

  it('normalizes user custom site entries into origin patterns', () => {
    expect(normalizeCustomSitePattern('  ')).toBeNull();
    expect(normalizeCustomSitePattern('example.com')).toBe('*://example.com/*');
    expect(normalizeCustomSitePattern('http://127.0.0.1:8123/movie.html')).toBe(
      'http://127.0.0.1/*',
    );
    expect(normalizeCustomSitePattern('*://*.mangadex.org/chapter/*')).toBe('*://*.mangadex.org/*');
  });
});

describe('normalizeCustomSitePattern', () => {
  it('rejects empty input', () => {
    expect(buildGrantBannerPattern('')).toBeNull();
    expect(buildGrantBannerPattern('?grant=')).toBeNull();
    expect(buildGrantBannerPattern('?grant=%20%20')).toBeNull();
  });

  it('normalizes a grant param from the options URL search', () => {
    expect(buildGrantBannerPattern('?grant=https%3A%2F%2Fexample.com%2F*')).toBe(
      'https://example.com/*',
    );
    expect(buildGrantBannerPattern('?grant=crunchyroll.com&x=1')).toBe('*://crunchyroll.com/*');
  });

  it('returns null when no usable grant is present', () => {
    expect(buildGrantBannerPattern('?other=1')).toBeNull();
    expect(buildGrantBannerPattern('?grant=%%%')).toBeNull();
  });
});

describe('enableSite', () => {
  it('requests permission first and registers only after it is granted', async () => {
    const pattern = 'https://example.com/*';
    expect(await enableSite(pattern)).toBe(true);
    expect(granted.has(pattern)).toBe(true);
    expect(registerCalls).toEqual([pattern]);
    expect(registered.has(pattern)).toBe(true);
  });

  it('is idempotent when the site is already registered', async () => {
    const pattern = 'https://example.com/*';
    await enableSite(pattern);
    await enableSite(pattern);
    expect(registerCalls).toEqual([pattern]);
  });

  it('reports failure without registering', async () => {
    const pattern = 'https://denied.example/*';
    expect(await enableSite(pattern)).toBe(false);
  });

  it('normalizes path-scoped connector patterns and ports to origin permissions', async () => {
    expect(permissionPattern('*://mangadex.org/chapter/*')).toBe('*://mangadex.org/*');
    expect(permissionPattern('http://127.0.0.1:8123/*')).toBe('http://127.0.0.1/*');
    expect(await enableSite('*://mangadex.org/chapter/*')).toBe(true);
    expect(granted.has('*://mangadex.org/*')).toBe(true);
    expect(registered.has('*://mangadex.org/*')).toBe(true);
    expect(await enableSite('http://127.0.0.1:8123/*')).toBe(true);
    expect(granted.has('http://127.0.0.1/*')).toBe(true);
    expect(registered.has('http://127.0.0.1/*')).toBe(true);
  });

  it('injects immediately into already-open matching tabs', async () => {
    openTabs.push({ id: 7, url: 'https://example.com/watch/1' });
    expect(await enableSite('https://example.com/*')).toBe(true);
    await vi.waitFor(() =>
      expect(executeCalls).toEqual([{ tabId: 7, files: ['/content-scripts/scrobbler.js'] }]),
    );
  });

  it('finishes consent and can revoke while an already-open tab is stalled', async () => {
    const pattern = 'https://example.com/*';
    const player = 'https://example.com/watch/1';
    openTabs.push({ id: 7, url: player }, { id: 8, url: 'https://example.com/watch/2' });
    const { promise: pending, resolve } = Promise.withResolvers<unknown[]>();
    // Exercise the promise overload used by production, not the callback overload.
    const scripting = browser.scripting as unknown as {
      executeScript(input: { target: { tabId: number }; files: string[] }): Promise<unknown[]>;
    };
    const execute = vi
      .spyOn(scripting, 'executeScript')
      .mockReturnValueOnce(pending)
      .mockResolvedValueOnce([]);
    const enable = enableSite(pattern);
    try {
      await vi.waitFor(() => expect(execute).toHaveBeenCalled());
      let enabled = false;
      void enable.then((granted) => {
        enabled = granted;
      });
      await vi.waitFor(() => expect(enabled).toBe(true), { timeout: 250 });
      await vi.waitFor(() => expect(execute).toHaveBeenCalledTimes(2));
      await disableSite(pattern);
      expect(await isTrackingAllowed(player)).toBe(false);
      expect(granted.has(pattern)).toBe(false);
      expect(registered.has(pattern)).toBe(false);
      expect(await listGrantedSites()).toEqual([]);
    } finally {
      resolve([]);
      await enable;
      execute.mockRestore();
    }
  });

  it('does not prime a pending lookup after the user revokes its grant', async () => {
    const pattern = 'https://example.com/*';
    const tab = { id: 7, url: 'https://example.com/watch/1' };
    openTabs.push(tab);
    const { promise, resolve } = Promise.withResolvers<typeof tab>();
    const tabs = browser.tabs as unknown as { get(id: number): Promise<typeof tab> };
    const lookup = vi.spyOn(tabs, 'get').mockReturnValueOnce(promise);
    try {
      await expect(enableSite(pattern)).resolves.toBe(true);
      await vi.waitFor(() => expect(lookup).toHaveBeenCalledExactlyOnceWith(7));
      await disableSite(pattern);
      resolve(tab);
      await new Promise((done) => setTimeout(done, 0));
      expect(executeCalls).toEqual([]);
      expect(await isTrackingAllowed(tab.url)).toBe(false);
      expect(granted.has(pattern)).toBe(false);
    } finally {
      resolve(tab);
      lookup.mockRestore();
    }
  });

  it('does not inject into a tab that navigated after it was listed', async () => {
    openTabs.push({ id: 7, url: 'https://example.com/watch/1' });
    const tab = vi.spyOn(browser.tabs, 'get').mockResolvedValueOnce({
      id: 7,
      url: 'https://other.example/watch/2',
    } as never);
    try {
      expect(await enableSite('https://example.com/*')).toBe(true);
      await vi.waitFor(() => expect(tab).toHaveBeenCalledExactlyOnceWith(7));
      expect(executeCalls).toEqual([]);
    } finally {
      tab.mockRestore();
    }
  });
});

describe('enableSites', () => {
  it('requests normalized unique origins in one call and registers all', async () => {
    const ok = await enableSites([
      '*://a.example/chapter/*',
      '*://a.example/series/*',
      '*://b.example/*',
    ]);
    expect(ok).toBe(true);
    expect([...granted]).toEqual(['*://a.example/*', '*://b.example/*']);
    expect(registerCalls).toEqual(['*://a.example/*', '*://b.example/*']);
  });
});

describe('listGrantedSites', () => {
  it('intersects granted permissions with registrations so an origin appears once', async () => {
    await enableSite('https://example.com/*');
    // A permission granted without a registration (or vice versa) must not show up.
    granted.add('https://orphan-permission.com/*');
    registered.add('https://orphan-registration.com/*');
    granted.add('https://orphan-registration.com/*'); // both, but no explicit tracking intent
    const sites = await listGrantedSites();
    expect(sites.map((site) => site.pattern)).toEqual(['https://example.com/*']);
  });

  it('shows the latest matching concrete origin activity for wildcard grants', async () => {
    await enableSite('*://*.example.com/*');
    await enableSite('https://other.com/*');
    store.set('lastActivity:https://www.example.com/*', 42_000);
    store.set('lastActivity:http://example.com/*', 43_000);
    store.set('lastActivity:https://example.com.evil.com/*', 99_000);
    expect(await listGrantedSites()).toEqual([
      { pattern: '*://*.example.com/*', lastActivity: 43_000 },
      { pattern: 'https://other.com/*', lastActivity: undefined },
    ]);
  });

  it('attaches the connector-written last-read timestamp when one exists', async () => {
    const pattern = 'https://example.com/*';
    await enableSite(pattern);
    store.set(`lastActivity:${pattern}`, 42_000);
    const [site] = await listGrantedSites();
    expect(site?.lastActivity).toBe(42_000);
  });
});

describe('disableSite', () => {
  it('unregisters then removes the permission', async () => {
    const pattern = 'https://example.com/*';
    await enableSite(pattern);
    await disableSite(pattern);
    expect(unregisterCalls).toContain(pattern);
    expect(registered.has(pattern)).toBe(false);
    expect(granted.has(pattern)).toBe(false);
  });

  it('requests browser revocation even when native script cleanup throws', async () => {
    const pattern = 'https://example.com/*';
    await enableSite(pattern);
    const native = vi
      .spyOn(browser.scripting, 'unregisterContentScripts')
      .mockRejectedValueOnce(new Error('native cleanup unavailable'));
    try {
      await expect(disableSite(pattern)).rejects.toThrow('native cleanup unavailable');
      expect(granted.has(pattern)).toBe(false);
      expect(registered.has(pattern)).toBe(true);
      expect(await isTrackingAllowed('https://example.com/any')).toBe(false);
      expect(await listGrantedSites()).toEqual([]);
    } finally {
      native.mockRestore();
    }
  });

  it('is safe to call on a site that was never enabled', async () => {
    await expect(disableSite('https://never.example/*')).resolves.toBeUndefined();
  });
});

describe('DEF-016 permission and session boundaries', () => {
  it.each(['<all_urls>', '*://*/*', '*://*.com/*'])(
    'rejects broad permission %s',
    async (pattern) => {
      expect(normalizeCustomSitePattern(pattern)).toBeNull();
      expect(await enableSite(pattern)).toBe(false);
      expect(granted.size).toBe(0);
      expect(registered.size).toBe(0);
    },
  );

  it('normalizes uppercase hosts and strips ports for popup permissions', () => {
    expect(normalizeCustomSitePattern('HTTPS://Example.COM/watch')).toBe('https://example.com/*');
    expect(originPattern('http://localhost:5173/read')).toBe('http://localhost/*');
  });

  it('does not turn a granted API origin into tracking intent at startup', async () => {
    granted.add('https://api.example.com/*');
    await reconcileSiteRegistrations();
    expect(registered.size).toBe(0);
  });

  it('unregisters revoked sites and prunes only matching sessions', async () => {
    const a = 'https://a.example.com/*';
    const b = 'https://a.example.com.evil.com/*';
    await enableSites([a, b]);
    const keyA = '11:https://a.example.com:fixture';
    const keyB = '12:https://a.example.com.evil.com:fixture';
    const sessionA = { url: 'https://a.example.com/watch', tabId: 11, connectorId: 'fixture' };
    const sessionB = {
      url: 'https://a.example.com.evil.com/watch',
      tabId: 12,
      connectorId: 'fixture',
    };
    store.set('sessions', { [keyA]: sessionA, [keyB]: sessionB });
    granted.delete(a);
    await Promise.all([reconcileSiteRegistrations(), reconcileSiteRegistrations()]);
    expect(registered.has(a)).toBe(false);
    expect(registered.has(b)).toBe(true);
    expect(unregisterCalls.filter((id) => id === a)).toHaveLength(1);
    expect(store.get('sessions')).toEqual({ [keyB]: sessionB });
    expect(store.has('session')).toBe(false);
  });

  it('stops already injected tracking when its registration is gone, and resumes on repair', async () => {
    const pattern = 'https://video.example/*';
    const page = 'https://video.example/watch';
    await enableSite(pattern);
    expect(await isTrackingAllowed(page)).toBe(true);

    registered.delete(pattern);
    expect(granted.has(pattern)).toBe(true);
    expect(store.get('trackedSiteIntent')).toEqual([pattern]);
    expect(await listGrantedSites()).toEqual([]);
    expect(await isTrackingAllowed(page)).toBe(false);

    await reconcileSiteRegistrations();
    expect(await isTrackingAllowed(page)).toBe(true);
  });

  it('does not substitute an incidental narrower grant for the registered tracking scope', async () => {
    const pattern = '*://*.video.example/*';
    const separate = 'https://channel.video.example/*';
    const page = 'https://channel.video.example/watch';
    await enableSite(pattern);
    granted.delete(pattern);
    granted.add(separate);
    expect(await listGrantedSites()).toEqual([]);
    expect(await isTrackingAllowed(page)).toBe(false);

    await enableSite(separate);
    expect(await isTrackingAllowed(page)).toBe(true);
  });

  it('cannot admit a sample when another page removed tracking intent during the native lookup', async () => {
    const pattern = 'https://video.example/*';
    await enableSite(pattern);
    const native = vi
      .spyOn(browser.scripting, 'getRegisteredContentScripts')
      .mockImplementationOnce(async () => {
        store.set('trackedSiteIntent', []);
        return [{ id: pattern }];
      });
    try {
      expect(await isTrackingAllowed('https://video.example/watch')).toBe(false);
    } finally {
      native.mockRestore();
    }
  });

  it('fails closed when the browser cannot read its registrations', async () => {
    const pattern = 'https://video.example/*';
    await enableSite(pattern);
    const native = vi
      .spyOn(browser.scripting, 'getRegisteredContentScripts')
      .mockRejectedValueOnce(new Error('Registration service unavailable'));
    try {
      expect(await isTrackingAllowed('https://video.example/watch')).toBe(false);
      expect(granted.has(pattern)).toBe(true);
      expect(store.get('trackedSiteIntent')).toEqual([pattern]);
    } finally {
      native.mockRestore();
    }
  });

  it('preserves intent and registrations when a permission lookup rejects', async () => {
    const a = 'https://a.example.com/*';
    const b = 'https://b.example.com/*';
    await enableSites([a, b]);
    const before = structuredClone(store.get('trackedSiteIntent'));
    const contains = vi.spyOn(browser.permissions, 'contains');
    contains.mockRejectedValueOnce(new Error('Permission API unavailable'));
    try {
      await expect(reconcileSiteRegistrations()).rejects.toThrow('Permission API unavailable');
      expect(store.get('trackedSiteIntent')).toEqual(before);
      expect([...registered]).toEqual([a, b]);
      expect(unregisterCalls).toEqual([]);
      expect(store.get('siteAccessRecovery')).toBeUndefined();
      contains.mockRejectedValueOnce(new Error('Permission API unavailable'));
      expect(await isTrackingAllowed('https://a.example.com/watch')).toBe(false);
    } finally {
      contains.mockRestore();
    }
    await reconcileSiteRegistrations();
    expect(await listGrantedSites()).toEqual([
      { pattern: a, lastActivity: undefined },
      { pattern: b, lastActivity: undefined },
    ]);
  });

  it('serializes concurrent registration restoration without duplicates', async () => {
    const pattern = 'https://example.com/*';
    await enableSite(pattern);
    registered.clear();
    registerCalls.length = 0;
    await Promise.all([reconcileSiteRegistrations(), reconcileSiteRegistrations()]);
    expect(registerCalls).toEqual([pattern]);
  });
});

describe('DEF-024 registration boundaries and races', () => {
  it('serializes overlapping registration and removal without leaving an unrelated grant', async () => {
    const a = 'https://race.example/*';
    const b = 'https://other.example/*';
    await enableSite(b);
    const enabling = enableSite(a);
    const disabling = disableSite(a);
    await Promise.all([enabling, disabling]);
    expect(registered.has(a)).toBe(false);
    expect(granted.has(a)).toBe(false);
    expect(registered.has(b)).toBe(true);
    expect(granted.has(b)).toBe(true);
    expect(await isTrackingAllowed('https://race.example/watch')).toBe(false);
    expect(await isTrackingAllowed('https://other.example/watch')).toBe(true);
  });

  it('defensively rejects an unrelated tab returned in a stale wildcard query', async () => {
    const pattern = 'https://*.example.com/*';
    // Simulate a stale browser query: the other origin also has its own permission,
    // so browser host enforcement alone cannot prove the intended registration scope.
    const unrelated = 'https://example.com.unrelated.test/*';
    granted.add(unrelated);
    await registerSite(unrelated);
    openTabs.push(
      { id: 10, url: 'https://sub.example.com/watch' },
      { id: 11, url: 'https://example.com.unrelated.test/watch' },
    );
    await enableSite(pattern);
    await vi.waitFor(() => expect(executeCalls.map((entry) => entry.tabId)).toEqual([10]));
  });
});

describe('every catalog site: simulated permission lifecycle', () => {
  it.each(SITE_CATALOG)('$label: grant, reconcile, revoke', async (site) => {
    const expected = [...new Set(site.patterns)].sort();
    expect(await enableSites(site.patterns)).toBe(true);
    expect((await listGrantedSites()).map((entry) => entry.pattern)).toEqual(expected);
    registered.clear();
    await reconcileSiteRegistrations();
    expect([...registered].sort()).toEqual(expected);
    for (const pattern of site.patterns) await disableSite(pattern);
    expect(await listGrantedSites()).toEqual([]);
    expect(granted.size).toBe(0);
    expect(registered.size).toBe(0);
  });
});
