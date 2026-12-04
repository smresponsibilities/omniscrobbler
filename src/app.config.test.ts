import { describe, expect, it, vi } from 'vitest';

const { store, launch } = vi.hoisted(() => ({
  store: new Map<string, unknown>(),
  launch: vi.fn(async () => 'https://ext-id.chromiumapp.org/#access_token=fixture'),
}));

vi.mock('wxt/browser', async () => ({
  browser: {
    storage: (await import('./test/fake-storage')).fakeStorage(store),
    identity: {
      getRedirectURL: () => 'https://ext-id.chromiumapp.org/',
      launchWebAuthFlow: launch,
    },
  },
}));

import { createAnilist } from './backends/anilist';
import { appConfig } from '../app.config';

describe('DEF-022 placeholder OAuth registration guard (contract-shape verification)', () => {
  it('rejects a placeholder client ID before starting authorization', async () => {
    const original = appConfig.clients.anilist.clientId;
    appConfig.clients.anilist.clientId = 'REPLACE_ME';
    try {
      await expect(createAnilist().connect()).rejects.toThrow(/client|registration|config/i);
      expect(launch).not.toHaveBeenCalled();
    } finally {
      appConfig.clients.anilist.clientId = original;
      store.clear();
    }
  });
});
