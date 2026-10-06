import { beforeEach, describe, expect, it, vi } from 'vitest';

const { registered, granted, registerCalls, unregisterCalls, store } = vi.hoisted(() => ({
  registered: new Set<string>(),
  granted: new Set<string>(),
  registerCalls: [] as string[],
  unregisterCalls: [] as string[],
  store: new Map<string, unknown>(),
}));

vi.mock('wxt/browser', () => ({
  browser: {
    storage: {
      local: {
        async get(key: string | null) {
          if (key === null) return Object.fromEntries(store);
          return store.has(key) ? { [key]: store.get(key) } : {};
        },
      },
    },
    permissions: {
      async getAll() {
        return { origins: [...granted] };
      },
      async request(req: { origins?: string[] }) {
        let ok = true;
        for (const origin of req.origins ?? []) {
          if (origin.includes('denied.')) {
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
        return [...registered].map((id) => ({ id, matches: [id], js: [] }));
      },
    },
  },
}));

import { disableSite, enableSite, listGrantedSites, originPattern } from './site-toggle';

beforeEach(() => {
  registered.clear();
  granted.clear();
  registerCalls.length = 0;
  unregisterCalls.length = 0;
  store.clear();
});

describe('originPattern', () => {
  it('reduces a full url to protocol, host and wildcard path', () => {
    expect(originPattern('https://www.netflix.com/watch/123?t=4')).toBe(
      'https://www.netflix.com/*',
    );
    expect(originPattern('http://localhost:5173/read/x')).toBe('http://localhost:5173/*');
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
});

describe('listGrantedSites', () => {
  it('intersects granted permissions with registrations so an origin appears once', async () => {
    await enableSite('https://example.com/*');
    // A permission granted without a registration (or vice versa) must not show up.
    granted.add('https://orphan-permission.com/*');
    registered.add('https://orphan-registration.com/*');
    const sites = await listGrantedSites();
    expect(sites.map((site) => site.pattern)).toEqual(['https://example.com/*']);
  });

  it('attaches the connector-written last-read timestamp when one exists', async () => {
    const pattern = 'https://example.com/*';
    await enableSite(pattern);
    store.set(`lastRead:${pattern}`, 42_000);
    const [site] = await listGrantedSites();
    expect(site?.lastRead).toBe(42_000);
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

  it('is safe to call on a site that was never enabled', async () => {
    await expect(disableSite('https://never.example/*')).resolves.toBeUndefined();
  });
});
