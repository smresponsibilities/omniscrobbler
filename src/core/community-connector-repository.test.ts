import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createCommunityConnectorRepository,
  fetchConnectorDefinition,
  getActiveRepository,
  loadCommunityRepository,
  refreshCommunityRepository,
  saveCommunityRepository,
  setActiveRepository,
  verifySignature,
} from './community-connector-repository';

const { store } = vi.hoisted(() => ({ store: new Map<string, unknown>() }));
vi.mock('wxt/browser', async () => ({
  browser: { storage: (await import('../test/fake-storage')).fakeStorage(store) },
}));

// Previously accepted digest for this fixture at b331ba68. It is not a cryptographic signature.
const repo = createCommunityConnectorRepository('https://example.com/feed.json', true);
repo.connectors = [
  {
    id: 'legacy',
    kind: 'movie',
    matches: ['*://example.com/*'],
    titleSelector: 'h1',
    signature: '64dfdace576ce',
  },
];

beforeEach(() => {
  store.clear();
  setActiveRepository(null);
});

describe('disabled community feeds', () => {
  it('never activates legacy definitions even through the setter', () => {
    setActiveRepository(repo);
    expect(getActiveRepository()).toBeNull();
  });

  it('rejects old signatures and caller-selected keys', () => {
    expect(verifySignature(repo, 'legacy', '64dfdace576ce')).toBe(false);
    expect(verifySignature({ ...repo, publicKey: 'custom' }, 'legacy', 'anything')).toBe(false);
  });

  it('blocks fetch, refresh and save without network or persistence', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('[]'));
    try {
      await expect(fetchConnectorDefinition(repo, 'legacy')).rejects.toThrow(/disabled/i);
      await expect(refreshCommunityRepository(repo.url)).rejects.toThrow(/disabled/i);
      await expect(saveCommunityRepository(repo)).rejects.toThrow(/disabled/i);
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(store.size).toBe(0);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('purges cached definitions without deleting unrelated settings', async () => {
    store.set('communityRepo', repo);
    store.set('settings', { theme: 'dark' });
    expect(await loadCommunityRepository()).toBeNull();
    expect(store.has('communityRepo')).toBe(false);
    expect(store.get('settings')).toEqual({ theme: 'dark' });
  });
});
