import { beforeEach, describe, expect, it, vi } from 'vitest';

const { registered, granted, registerCalls, unregisterCalls } = vi.hoisted(() => ({
  registered: new Set<string>(),
  granted: new Set<string>(),
  registerCalls: [] as string[],
  unregisterCalls: [] as string[],
}));

vi.mock('wxt/browser', () => ({
  browser: {
    permissions: {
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

import { disableSite, enableSite, originPattern } from './site-toggle';

beforeEach(() => {
  registered.clear();
  granted.clear();
  registerCalls.length = 0;
  unregisterCalls.length = 0;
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
