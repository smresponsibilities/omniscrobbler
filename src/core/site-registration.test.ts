import { beforeEach, describe, expect, it, vi } from 'vitest';

const { registerContentScripts, unregisterContentScripts, getRegisteredContentScripts } =
  vi.hoisted(() => ({
    registerContentScripts: vi.fn(async () => undefined),
    unregisterContentScripts: vi.fn(async () => undefined),
    getRegisteredContentScripts: vi.fn(async () => [{ id: '*://a.example/*' }]),
  }));

vi.mock('wxt/browser', () => ({
  browser: {
    scripting: {
      registerContentScripts,
      unregisterContentScripts,
      getRegisteredContentScripts,
    },
  },
}));

import { logRegisteredSites, registerSite, unregisterSite } from './site-registration';

beforeEach(() => {
  registerContentScripts.mockClear();
  unregisterContentScripts.mockClear();
  getRegisteredContentScripts.mockClear();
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
