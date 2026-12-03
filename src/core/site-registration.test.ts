import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  registerContentScripts,
  unregisterContentScripts,
  getRegisteredContentScripts,
  getAllPermissions,
} = vi.hoisted(() => ({
  registerContentScripts: vi.fn(async () => undefined),
  unregisterContentScripts: vi.fn(async () => undefined),
  getRegisteredContentScripts: vi.fn(async () => [{ id: '*://a.example/*' }]),
  getAllPermissions: vi.fn(async () => ({ origins: ['*://a.example/*', '*://b.example/*'] })),
}));

vi.mock('wxt/browser', () => ({
  browser: {
    permissions: {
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
  registerSite,
  unregisterSite,
} from './site-registration';

beforeEach(() => {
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
      },
    ]);
  });
});

describe('unregisterSite', () => {
  it('removes the registration by the same id', async () => {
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
      },
    ]);
  });

  it('skips origins already registered and survives individual registration errors', async () => {
    getAllPermissions.mockResolvedValueOnce({
      origins: ['*://a.example/*', '*://bad.example/*', '*://c.example/*'],
    });
    registerContentScripts.mockRejectedValueOnce(new Error('invalid pattern'));
    const result = await reconcileSiteRegistrations();
    expect(result.restored).toEqual(['*://c.example/*']);
  });
});
