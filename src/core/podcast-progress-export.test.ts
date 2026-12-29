import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { store } = vi.hoisted(() => ({ store: new Map<string, unknown>() }));

vi.mock('wxt/browser', async () => ({
  browser: { storage: (await import('../test/fake-storage')).fakeStorage(store) },
}));

import {
  PODCAST_FEEDS_KEY,
  PODCAST_FEED_BYTES,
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

  it('restores a large native export without raising the durable storage limit', async () => {
    const initial = state();
    const template = initial.feeds[0]!;
    const segments = Array.from({ length: 100 }, (_, n) => ({ start: n * 3, end: n * 3 + 1 }));
    initial.feeds = Array.from({ length: 3 }, (_, index) => ({
      ...template,
      id: crypto.randomUUID(),
      url: 'https://fixture.invalid/' + index,
      episodes: Array.from({ length: 137 }, (_, episode) => ({
        ...template.episodes[0]!,
        guid: 'stable-episode-µ-' + episode,
        title: 'Fixture episode ' + episode,
        updatedAt: 1700000001000,
        finishedAt: 1700000001000,
        segments,
      })),
    }));
    const bytes = (raw: string) => new TextEncoder().encode(raw).length;
    const original = podcastProgressExport(initial);
    const raw = JSON.stringify(original, null, 2);
    expect(bytes(JSON.stringify(initial))).toBeLessThan(PODCAST_FEED_BYTES);
    expect(bytes(raw)).toBeGreaterThan(PODCAST_FEED_BYTES);
    expect(bytes(raw)).toBeLessThan(PODCAST_RESTORE_BYTES);
    const over = structuredClone(original);
    over.feeds[0]!.episodes.push(
      ...over.feeds[0]!.episodes.slice(0, 50).map((row) => ({ ...row, guid: 'more-' + row.guid })),
    );
    const oversized = JSON.stringify(over);
    expect(bytes(oversized)).toBeLessThan(PODCAST_RESTORE_BYTES);
    await expect(previewPodcastRestore(oversized)).rejects.toThrow(
      'Podcast feed storage limit reached.',
    );
    await expect(restorePodcastProgress(oversized)).rejects.toThrow(
      'Podcast feed storage limit reached.',
    );
    expect(store.size).toBe(0);
    expect(podcastProgressExport(await previewPodcastRestore(raw))).toEqual(original);
    expect(store.size).toBe(0);
    await restorePodcastProgress(raw);
    expect(podcastProgressExport(podcastFeedState(store.get(PODCAST_FEEDS_KEY)))).toEqual(original);
    expect(() => parsePodcastProgressRestore(raw.padEnd(PODCAST_RESTORE_BYTES + 1, ' '))).toThrow(
      'Podcast progress export exceeds 4 MiB.',
    );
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
