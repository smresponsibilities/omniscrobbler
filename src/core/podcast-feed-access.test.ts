import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PodcastHostAccessRequired,
  assertPodcastAccess,
  podcastAccessScope,
  requestPodcastAccess,
} from './podcast-feed-access';
import { addPodcastFeed, changePodcastFeeds, listPodcastFeeds } from './podcast-feeds';

const { data, request, contains } = vi.hoisted(() => ({
  data: new Map<string, unknown>(),
  request: vi.fn(),
  contains: vi.fn(),
}));
vi.mock('wxt/browser', async () => ({
  browser: {
    storage: (await import('../test/fake-storage')).fakeStorage(data),
    permissions: { request, contains },
  },
}));

const first = 'http://127.0.0.1:1234/first.xml';
const second = 'http://127.0.0.1:2345/second.xml';
const permission = { origins: ['http://127.0.0.1/*'] };
beforeEach(() => {
  data.clear();
  request.mockReset();
  contains.mockReset();
});

describe('explicit RSS feed host decisions', () => {
  it('does not treat ordinary public CORS as authorization after a native denial', async () => {
    await expect(assertPodcastAccess(first, true)).resolves.toBeUndefined();
    expect(contains).not.toHaveBeenCalled();
    request.mockResolvedValue(false);
    await expect(requestPodcastAccess([first, second], true)).resolves.toBe(false);
    expect(request).toHaveBeenCalledExactlyOnceWith(permission);
    // A grant from a different flow is not a fresh, explicit podcast decision.
    contains.mockResolvedValue(true);
    await expect(assertPodcastAccess(second, true)).rejects.toBeInstanceOf(
      PodcastHostAccessRequired,
    );
    await expect(
      assertPodcastAccess('https://unrelated.invalid/feed', true),
    ).resolves.toBeUndefined();
    request.mockResolvedValue(true);
    await expect(requestPodcastAccess([second], true)).resolves.toBe(true);
    await expect(assertPodcastAccess(first, true)).resolves.toBeUndefined();
    contains.mockResolvedValue(false);
    await expect(assertPodcastAccess(second, true)).rejects.toBeInstanceOf(
      PodcastHostAccessRequired,
    );
  });

  it('keeps exact Chromium port scopes separate and retains a dismissal', async () => {
    expect(podcastAccessScope(first, false)).toBe('http://127.0.0.1:1234/*');
    request.mockRejectedValue(new Error('Native prompt dismissed'));
    await expect(requestPodcastAccess([first], false)).rejects.toThrow('Native prompt dismissed');
    await expect(assertPodcastAccess(first, false)).rejects.toBeInstanceOf(
      PodcastHostAccessRequired,
    );
    await expect(assertPodcastAccess(second, false)).resolves.toBeUndefined();
  });

  it('refuses a network-backed write after native permission is revoked and leaves local progress writable', async () => {
    request.mockResolvedValue(true);
    contains.mockResolvedValue(true);
    await requestPodcastAccess([first], true);
    await assertPodcastAccess(first, true);
    const edit = (state: Awaited<ReturnType<typeof listPodcastFeeds>>) =>
      addPodcastFeed(state, first, {
        title: 'Local test feed',
        episodes: [{ guid: 'sample', title: 'Test episode' }],
        truncated: false,
      });
    contains.mockResolvedValue(false);
    await expect(
      changePodcastFeeds(edit, () => assertPodcastAccess(first, true)),
    ).rejects.toBeInstanceOf(PodcastHostAccessRequired);
    expect((await listPodcastFeeds()).feeds).toEqual([]);
    contains.mockResolvedValue(true);
    await changePodcastFeeds(edit, () => assertPodcastAccess(first, true));
    contains.mockResolvedValue(false);
    await changePodcastFeeds((state) => ({
      ...state,
      feeds: state.feeds.map((feed) => ({ ...feed, title: 'Local revised title' })),
    }));
    expect((await listPodcastFeeds()).feeds[0]?.title).toBe('Local revised title');
  });
});
