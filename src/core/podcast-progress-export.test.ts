import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { store } = vi.hoisted(() => ({ store: new Map<string, unknown>() }));

vi.mock('wxt/browser', async () => ({
  browser: { storage: (await import('../test/fake-storage')).fakeStorage(store) },
}));

import {
  PODCAST_FEEDS_KEY,
  PODCAST_FEED_LIMIT,
  PODCAST_RESTORE_BYTES,
  PODCAST_SEGMENT_LIMIT,
  addPodcastFeed,
  finishPodcastEpisode,
  parsePodcastProgressRestore,
  podcastFeedState,
  podcastProgressExport,
  podcastStoreIsEmpty,
  previewPodcastRestore,
  recordPodcastResume,
  recordPodcastSegment,
  restorePodcastProgress,
} from './podcast-feeds';

const feedUrl = 'https://feeds.example.test/progress.xml';
const parsedFeed = {
  title: 'Show',
  episodes: [
    { guid: 'episode-one', title: 'First episode' },
    { guid: 'episode-two', title: 'Second episode' },
  ],
  truncated: false,
};

function state() {
  let data = addPodcastFeed({ version: 1, feeds: [] }, feedUrl, parsedFeed, 100);
  const feed = data.feeds[0]!;
  data = recordPodcastResume(
    data,
    { feedId: feed.id, guid: 'episode-one', positionSeconds: 80 },
    200,
  );
  data = recordPodcastSegment(
    data,
    { feedId: feed.id, guid: 'episode-one', start: 0, end: 70 },
    300,
  );
  data = finishPodcastEpisode(data, { feedId: feed.id, guid: 'episode-one' }, 400);
  return data;
}

beforeEach(() => store.clear());
afterEach(() => {
  vi.unstubAllGlobals();
  store.clear();
});

describe('podcast progress export and strict restore', () => {
  it('exports progress fields only and strictly preserves them on restore', () => {
    const data = state();
    const exported = podcastProgressExport(data);
    expect(exported).toEqual({
      version: 1,
      provenance: 'local-podcast-progress',
      feeds: [
        {
          url: feedUrl,
          title: 'Show',
          episodes: [
            {
              guid: 'episode-one',
              title: 'First episode',
              positionSeconds: 80,
              segments: [{ start: 0, end: 70 }],
              finished: true,
            },
            {
              guid: 'episode-two',
              title: 'Second episode',
              positionSeconds: 0,
              segments: [],
              finished: false,
            },
          ],
        },
      ],
    });
    const text = JSON.stringify(exported);
    expect(text).not.toMatch(/permission|credential|token|password/i);
    const restored = parsePodcastProgressRestore(text, 900);
    expect(restored.feeds).toHaveLength(1);
    const feed = restored.feeds[0]!;
    expect(feed).toMatchObject({ url: feedUrl, title: 'Show', updatedAt: 900 });
    expect(feed.id).not.toBe(data.feeds[0]!.id);
    expect(feed.episodes[0]).toEqual({
      guid: 'episode-one',
      title: 'First episode',
      positionSeconds: 80,
      segments: [{ start: 0, end: 70 }],
      finished: true,
      finishedAt: 900,
      updatedAt: 900,
    });
    expect(feed.episodes[1]).toEqual({
      guid: 'episode-two',
      title: 'Second episode',
      positionSeconds: 0,
      segments: [],
      finished: false,
      updatedAt: 900,
    });
    expect(podcastStoreIsEmpty({ version: 1, feeds: [] })).toBe(true);
    expect(podcastStoreIsEmpty(restored)).toBe(false);
  });

  it('previews and restores only into an empty podcast store without provider delivery', async () => {
    const raw = JSON.stringify(podcastProgressExport(state()));
    const fetchImpl = vi.fn();
    vi.stubGlobal('fetch', fetchImpl);
    const preview = await previewPodcastRestore(raw);
    expect(preview.feeds[0]).toMatchObject({ url: feedUrl, title: 'Show' });
    expect(preview.feeds[0]!.episodes[0]).toMatchObject({
      guid: 'episode-one',
      positionSeconds: 80,
      segments: [{ start: 0, end: 70 }],
      finished: true,
    });
    expect(store.size).toBe(0);
    await restorePodcastProgress(raw);
    expect([...store.keys()]).toEqual([PODCAST_FEEDS_KEY]);
    const saved = podcastFeedState(store.get(PODCAST_FEEDS_KEY));
    expect(saved.feeds[0]).toMatchObject({ url: feedUrl, title: 'Show' });
    expect(saved.feeds[0]!.episodes[0]).toMatchObject({
      guid: 'episode-one',
      positionSeconds: 80,
      segments: [{ start: 0, end: 70 }],
      finished: true,
    });
    expect(saved.feeds[0]!.episodes[1]).toMatchObject({
      guid: 'episode-two',
      positionSeconds: 0,
      segments: [],
      finished: false,
    });
    expect(fetchImpl).not.toHaveBeenCalled();
    await expect(previewPodcastRestore(raw)).rejects.toThrow();
    await expect(restorePodcastProgress(raw)).rejects.toThrow();
    expect(podcastFeedState(store.get(PODCAST_FEEDS_KEY))).toEqual(saved);
  });

  it('rejects unknown fields, duplicate identities, invalid bounds and forged provenance', () => {
    const exported = podcastProgressExport(state());
    const parse = (value: unknown) => parsePodcastProgressRestore(JSON.stringify(value));
    expect(() => parsePodcastProgressRestore('{invalid')).toThrow();
    expect(() => parsePodcastProgressRestore(' '.repeat(PODCAST_RESTORE_BYTES + 1))).toThrow();
    expect(() => parse({ ...exported, version: 2 })).toThrow();
    expect(() => parse({ ...exported, provenance: 'manual' })).toThrow();
    expect(() => parse({ ...exported, permissions: ['<all_urls>'] })).toThrow();
    const feed = exported.feeds[0]!;
    const episode = feed.episodes[0]!;
    const forged = (change: unknown) => ({ ...exported, feeds: [change] });
    expect(() => parse({ ...exported, feeds: [feed, feed] })).toThrow();
    expect(() => parse(forged({ ...feed, id: crypto.randomUUID() }))).toThrow();
    expect(() => parse(forged({ ...feed, url: feed.url + '#x' }))).toThrow();
    expect(() =>
      parse(forged({ ...feed, url: 'https://u:p@feeds.example.test/progress.xml' })),
    ).toThrow();
    expect(() => parse(forged({ ...feed, title: ' Show ' }))).toThrow();
    expect(() => parse(forged({ ...feed, episodes: [] }))).toThrow();
    expect(() => parse(forged({ ...feed, episodes: [episode, episode] }))).toThrow();
    expect(() =>
      parse(forged({ ...feed, episodes: [{ ...episode, credential: 'secret' }] })),
    ).toThrow();
    expect(() =>
      parse(forged({ ...feed, episodes: [{ ...episode, positionSeconds: -1 }] })),
    ).toThrow();
    expect(() => parse(forged({ ...feed, episodes: [{ ...episode, finished: 'yes' }] }))).toThrow();
    expect(() =>
      parse(forged({ ...feed, episodes: [{ ...episode, segments: [{ start: 10, end: 10 }] }] })),
    ).toThrow();
    expect(() =>
      parse(
        forged({
          ...feed,
          episodes: [
            {
              ...episode,
              segments: [
                { start: 0, end: 10 },
                { start: 10, end: 20 },
              ],
            },
          ],
        }),
      ),
    ).toThrow();
    expect(() =>
      parse(
        forged({
          ...feed,
          episodes: [
            {
              ...episode,
              segments: [
                { start: 0, end: 10 },
                { start: 5, end: 20 },
              ],
            },
          ],
        }),
      ),
    ).toThrow();
    expect(() =>
      parse(
        forged({
          ...feed,
          episodes: [{ ...episode, segments: [{ start: 0, end: 10, credential: 'x' }] }],
        }),
      ),
    ).toThrow();
    expect(() =>
      parse(
        forged({
          ...feed,
          episodes: [
            {
              ...episode,
              segments: Array.from({ length: PODCAST_SEGMENT_LIMIT + 1 }, (_, index) => ({
                start: index * 2,
                end: index * 2 + 1,
              })),
            },
          ],
        }),
      ),
    ).toThrow();
    expect(() =>
      parse({
        ...exported,
        feeds: Array.from({ length: PODCAST_FEED_LIMIT + 1 }, (_, index) => ({
          ...feed,
          url: 'https://feeds.example.test/' + index + '.xml',
          episodes: [{ ...episode, segments: [] }],
        })),
      }),
    ).toThrow();
  });
});
