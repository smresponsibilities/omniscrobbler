import { describe, expect, it, vi } from 'vitest';

const { connectedIds } = vi.hoisted(() => ({ connectedIds: new Set<string>() }));

vi.mock('wxt/browser', () => ({
  browser: {
    storage: {
      local: {
        async get(key: string) {
          return { [key]: [...connectedIds] };
        },
      },
    },
  },
}));

import { appConfig } from '../../app.config';
import { backendsFor, connectedBackends, registry } from './index';
import type { Backend } from '../types';

describe('registry', () => {
  it('lists the nine backends in the fixed search-priority order', () => {
    expect(registry.map((backend) => backend.id)).toEqual([
      'trakt',
      'simkl',
      'anilist',
      'mal',
      'kitsu',
      'neodb',
      'hardcover',
      'kosync',
      'webhook',
    ]);
  });
});

describe('backendsFor', () => {
  it("filters by 'supports' while preserving the registry order", () => {
    // Manga is the discriminating kind: Trakt and Simkl never support it.
    expect(backendsFor('manga').map((backend) => backend.id)).toEqual([
      'anilist',
      'mal',
      'kitsu',
      'neodb',
      'kosync',
      'webhook',
    ]);
    expect(backendsFor('novel').map((backend) => backend.id)).toEqual([
      'neodb',
      'hardcover',
      'kosync',
      'webhook',
    ]);
    expect(
      backendsFor('show')
        .map((backend) => backend.id)
        .slice(0, 2),
    ).toEqual(['trakt', 'simkl']);
  });
});

describe('connectedBackends', () => {
  // A complete stub rather than a spread of a registry entry: spreading widens the optional
  // members of Backend, which is exactly the shape mismatch this test would then assert on.
  const stub: Backend = {
    id: 'stub',
    supports: ['movie'],
    isConnected: () => Promise.resolve(false),
    connect: () => Promise.resolve(),
    disconnect: () => Promise.resolve(),
    search: () => Promise.resolve([]),
    scrobble: () => Promise.resolve(),
  };
  const fake = (id: string, ok: boolean): Backend => ({
    ...stub,
    id,
    isConnected: () => Promise.resolve(ok),
  });

  it('returns only backends whose isConnected() answers true, in order', async () => {
    const connected = await connectedBackends([
      fake('trakt', false),
      fake('anilist', true),
      fake('webhook', true),
    ]);
    expect(connected.map((backend) => backend.id)).toEqual(['anilist', 'webhook']);
  });

  it('treats a throwing probe as not connected instead of failing the scan', async () => {
    const broken: Backend = {
      ...stub,
      id: 'broken',
      isConnected: () => Promise.reject(new Error('boom')),
    };
    expect(await connectedBackends([broken, fake('webhook', true)])).toHaveLength(1);
  });
});

describe('appConfig', () => {
  it('has exactly one placeholder entry per backend that needs one', () => {
    expect(Object.keys(appConfig.clients).sort()).toEqual(['anilist', 'mal', 'simkl', 'trakt']);
    for (const client of Object.values(appConfig.clients)) {
      expect(client.clientId).toBe('REPLACE_ME');
    }
    // Only Trakt's device flow requires a secret.
    expect(appConfig.clients.trakt?.clientSecret).toBe('REPLACE_ME');
    expect(appConfig.clients.anilist?.clientSecret).toBeUndefined();
    expect(appConfig.clients.mal?.clientSecret).toBeUndefined();
    expect(appConfig.clients.simkl?.clientSecret).toBeUndefined();
  });
});
