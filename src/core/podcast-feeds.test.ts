import { DOMParser } from 'linkedom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PODCAST_EPISODE_LIMIT,
  PODCAST_FEED_LIMIT,
  PODCAST_SEGMENT_LIMIT,
  addPodcastFeed,
  deletePodcastFeed,
  fetchPodcastFeed,
  finishPodcastEpisode,
  parsePodcastFeed,
  podcastFeedPermissionPattern,
  podcastFeedState,
  podcastFeedUrl,
  recordPodcastResume,
  recordPodcastSegment,
  refreshPodcastFeed,
} from './podcast-feeds';

const feedXml = (title: string, items: Array<{ guid?: string; title?: string }>) =>
  '<?xml version="1.0"?><rss version="2.0"><channel><title>' +
  title +
  '</title>' +
  items
    .map(
      (item) =>
        '<item>' +
        (item.guid === undefined ? '' : '<guid>' + item.guid + '</guid>') +
        (item.title === undefined ? '' : '<title>' + item.title + '</title>') +
        '</item>',
    )
    .join('') +
  '</channel></rss>';

const parsed = (title = 'Show') => ({
  title,
  episodes: [
    { guid: 'episode-one', title: 'First episode' },
    { guid: 'episode-two', title: 'Second episode' },
  ],
  truncated: false,
});

beforeEach(() => vi.stubGlobal('DOMParser', DOMParser));
afterEach(() => vi.unstubAllGlobals());

describe('podcast feed host access', () => {
  it('asks for only the explicit scheme and host while retaining the fetch port and path', () => {
    const url = 'http://127.0.0.1:8123/feed.xml?before=10';
    expect(podcastFeedPermissionPattern(url)).toBe('http://127.0.0.1/*');
    expect(podcastFeedUrl(url).href).toBe(url);
    expect(podcastFeedPermissionPattern('https://[::1]:8123/feed.xml')).toBe('https://[::1]/*');
    expect(podcastFeedPermissionPattern('https://podcast.example:8443/feed.xml')).toBe(
      'https://podcast.example/*',
    );
    for (const invalid of [
      'https://me:password@example.test/',
      'ftp://example.test/rss',
      '<all_urls>',
    ])
      expect(() => podcastFeedPermissionPattern(invalid)).toThrow();
  });
});

describe('podcast feed parsing', () => {
  it('identifies episodes by GUID and skips missing or duplicate GUIDs', () => {
    const xml = feedXml('Fixture Show', [
      { guid: 'one', title: 'Same title' },
      { guid: 'two', title: 'Same title' },
      { guid: 'one', title: 'Duplicate GUID' },
      { title: 'Missing GUID' },
      { guid: 'three', title: 'Third episode' },
    ]);
    expect(parsePodcastFeed(xml)).toEqual({
      title: 'Fixture Show',
      episodes: [
        { guid: 'one', title: 'Same title' },
        { guid: 'two', title: 'Same title' },
        { guid: 'three', title: 'Third episode' },
      ],
      truncated: false,
    });
    expect(() => parsePodcastFeed(feedXml('Empty Show', [{ title: 'No GUID' }]))).toThrow();
    expect(() => parsePodcastFeed('<html></html>')).toThrow();
    expect(() => parsePodcastFeed('<rss><channel></channel></rss>')).toThrow();
  });

  it('keeps the bounded episode window', () => {
    const items = Array.from({ length: PODCAST_EPISODE_LIMIT + 2 }, (_, index) => ({
      guid: 'guid-' + index,
      title: 'Episode ' + index,
    }));
    const result = parsePodcastFeed(feedXml('Large Show', items));
    expect(result.episodes).toHaveLength(PODCAST_EPISODE_LIMIT);
    expect(result.truncated).toBe(true);
  });

  it('releases a stalled refresh after response headers and permits a new fetch', async () => {
    vi.useFakeTimers();
    let stalled: ReadableStreamDefaultController<Uint8Array> | undefined;
    let signal: AbortSignal | undefined;
    const url = 'https://feeds.example.test/slow.xml';
    try {
      const wait = fetchPodcastFeed(url, {
        fetchImpl: async (_url, init) => {
          signal = init!.signal!;
          return new Response(
            new ReadableStream<Uint8Array>({
              start(controller) {
                stalled = controller;
                controller.enqueue(new TextEncoder().encode('<rss>'));
                signal!.addEventListener(
                  'abort',
                  () => controller.error(new TypeError('Failed to fetch')),
                  {
                    once: true,
                  },
                );
              },
            }),
          );
        },
      });
      const settled = wait.then(
        () => 'unexpected success',
        (error: Error) => error.message,
      );
      await vi.advanceTimersByTimeAsync(15_001);
      expect(signal?.aborted).toBe(true);
      expect(await settled).toBe('Podcast feed timed out. Try again.');
      const next = await fetchPodcastFeed(url, {
        fetchImpl: async () =>
          new Response(feedXml('Recovered', [{ guid: 'ok', title: 'Recovered episode' }])),
      });
      expect(next.episodes[0]?.guid).toBe('ok');
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      if (stalled && !signal?.aborted) stalled.close();
      vi.useRealTimers();
    }
  });

  it('fetches only a bounded HTTP(S) feed URL', async () => {
    const fetchImpl = vi.fn(
      async (_url: string | URL, _init?: RequestInit) =>
        new Response(feedXml('Fetched Show', [{ guid: 'fetched', title: 'Fetched episode' }])),
    );
    const result = await fetchPodcastFeed('https://feeds.example.test/show.xml?token=abc', {
      fetchImpl,
    });
    expect(result.title).toBe('Fetched Show');
    expect(result.episodes).toEqual([{ guid: 'fetched', title: 'Fetched episode' }]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(String(url)).toBe('https://feeds.example.test/show.xml?token=abc');
    expect(init).toMatchObject({ credentials: 'omit', redirect: 'error' });
    for (const value of [
      'ftp://feeds.example.test/show.xml',
      'https://u:p@feeds.example.test/a',
      'https://feeds.example.test/a#x',
      'not a url',
    ]) {
      expect(() => podcastFeedUrl(value)).toThrow();
    }
    await expect(
      fetchPodcastFeed('https://feeds.example.test/show.xml', {
        fetchImpl: async () => new Response('missing', { status: 404 }),
      }),
    ).rejects.toThrow();
    await expect(
      fetchPodcastFeed('https://feeds.example.test/show.xml', {
        fetchImpl: async () =>
          new Response('<rss></rss>', {
            status: 200,
            headers: { 'Content-Length': String(2 * 1024 * 1024) },
          }),
      }),
    ).rejects.toThrow();
  });
});

describe('bounded podcast feed store', () => {
  function state() {
    return addPodcastFeed(
      { version: 1, feeds: [] },
      'https://feeds.example.test/show.xml',
      parsed(),
      100,
    );
  }

  it('adds feeds with default episode progress and updates matching GUIDs without auto-completion', () => {
    let data = state();
    expect(data.feeds).toHaveLength(1);
    const feed = data.feeds[0]!;
    expect(feed).toMatchObject({ url: 'https://feeds.example.test/show.xml', title: 'Show' });
    expect(feed.episodes).toHaveLength(2);
    expect(feed.episodes[0]).toMatchObject({
      guid: 'episode-one',
      title: 'First episode',
      positionSeconds: 0,
      segments: [],
      finished: false,
    });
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
    const updated = addPodcastFeed(
      data,
      'https://feeds.example.test/show.xml',
      {
        title: 'Show renamed',
        episodes: [
          { guid: 'episode-one', title: 'First episode renamed' },
          { guid: 'episode-three', title: 'Third episode' },
        ],
        truncated: false,
      },
      400,
    );
    expect(updated.feeds).toHaveLength(1);
    const nextFeed = updated.feeds[0]!;
    expect(nextFeed.id).toBe(feed.id);
    expect(nextFeed.title).toBe('Show renamed');
    expect(nextFeed.episodes).toHaveLength(2);
    expect(nextFeed.episodes[0]).toMatchObject({
      guid: 'episode-one',
      title: 'First episode renamed',
      positionSeconds: 80,
      segments: [{ start: 0, end: 70 }],
      finished: false,
    });
    expect(nextFeed.episodes[1]).toMatchObject({ guid: 'episode-three', finished: false });
  });

  it('records resume and merged listened segments without marking completion', () => {
    const initial = state();
    const feed = initial.feeds[0]!;
    const input = { feedId: feed.id, guid: 'episode-one' };
    let data = recordPodcastResume(initial, { ...input, positionSeconds: 30 }, 200);
    expect(data.feeds[0]!.episodes[0]).toMatchObject({ positionSeconds: 30, finished: false });
    data = recordPodcastResume(data, { ...input, positionSeconds: 10 }, 250);
    expect(data.feeds[0]!.episodes[0]).toMatchObject({ positionSeconds: 10, finished: false });
    data = recordPodcastSegment(data, { ...input, start: 0, end: 20 }, 300);
    data = recordPodcastSegment(data, { ...input, start: 20, end: 35 }, 350);
    data = recordPodcastSegment(data, { ...input, start: 50, end: 60 }, 400);
    expect(data.feeds[0]!.episodes[0]).toMatchObject({
      segments: [
        { start: 0, end: 35 },
        { start: 50, end: 60 },
      ],
      finished: false,
    });
    expect(() => recordPodcastSegment(data, { ...input, start: 10, end: 5 }, 500)).toThrow();
    expect(() => recordPodcastResume(data, { ...input, positionSeconds: -1 }, 500)).toThrow();
    expect(() =>
      recordPodcastResume(data, { feedId: 'missing', guid: 'episode-one', positionSeconds: 1 }),
    ).toThrow();
    expect(() =>
      recordPodcastSegment(data, { ...input, start: 0, end: 1, guid: 'missing' }),
    ).toThrow();
  });

  it('supports explicit finished action and keeps it after resume or segment changes', () => {
    const initial = state();
    const feed = initial.feeds[0]!;
    const input = { feedId: feed.id, guid: 'episode-one' };
    let data = recordPodcastSegment(initial, { ...input, start: 0, end: 10 }, 200);
    expect(data.feeds[0]!.episodes[0]!.finished).toBe(false);
    data = finishPodcastEpisode(data, input, 300);
    expect(data.feeds[0]!.episodes[0]).toMatchObject({
      finished: true,
      finishedAt: 300,
    });
    const unchanged = finishPodcastEpisode(data, input, 400);
    expect(unchanged).toEqual(data);
    data = recordPodcastResume(data, { ...input, positionSeconds: 20 }, 500);
    expect(data.feeds[0]!.episodes[0]).toMatchObject({ finished: true, finishedAt: 300 });
    expect(() => finishPodcastEpisode(data, { feedId: feed.id, guid: 'missing' })).toThrow();
  });

  it('refreshes feeds by GUID, keeping progress and explicit completion', () => {
    let data = state();
    const feed = data.feeds[0]!;
    const base = { feedId: feed.id, guid: 'episode-one' };
    data = recordPodcastResume(data, { ...base, positionSeconds: 80 }, 200);
    data = recordPodcastSegment(data, { ...base, start: 0, end: 70 }, 300);
    data = finishPodcastEpisode(data, base, 400);
    data = recordPodcastResume(
      data,
      { feedId: feed.id, guid: 'episode-two', positionSeconds: 15 },
      250,
    );
    const before = JSON.stringify(data);
    const refreshed = refreshPodcastFeed(
      data,
      feed.id,
      {
        title: 'Show refreshed',
        episodes: [
          { guid: 'episode-one', title: 'First episode renamed' },
          { guid: 'episode-three', title: 'Third episode' },
        ],
        truncated: false,
      },
      500,
    );
    expect(refreshed.feeds).toHaveLength(1);
    const nextFeed = refreshed.feeds[0]!;
    expect(nextFeed).toMatchObject({
      id: feed.id,
      url: feed.url,
      title: 'Show refreshed',
      updatedAt: 500,
    });
    expect(nextFeed.episodes).toHaveLength(3);
    expect(nextFeed.episodes[0]).toMatchObject({
      guid: 'episode-one',
      title: 'First episode renamed',
      positionSeconds: 80,
      segments: [{ start: 0, end: 70 }],
      finished: true,
      finishedAt: 400,
      updatedAt: 500,
    });
    expect(nextFeed.episodes[1]).toMatchObject({
      guid: 'episode-three',
      title: 'Third episode',
      positionSeconds: 0,
      segments: [],
      finished: false,
      updatedAt: 500,
    });
    expect(nextFeed.episodes[2]).toMatchObject({
      guid: 'episode-two',
      title: 'Second episode',
      positionSeconds: 15,
      finished: false,
    });
    expect(() =>
      refreshPodcastFeed(data, 'missing', {
        title: 'Show',
        episodes: [{ guid: 'x', title: 'X' }],
        truncated: false,
      }),
    ).toThrow();
    expect(() =>
      refreshPodcastFeed(data, feed.id, {
        title: '',
        episodes: [{ guid: 'x', title: 'X' }],
        truncated: false,
      }),
    ).toThrow();
    expect(() =>
      refreshPodcastFeed(data, feed.id, {
        title: 'Show',
        episodes: [
          { guid: 'x', title: 'X' },
          { guid: 'x', title: 'Y' },
        ],
        truncated: false,
      }),
    ).toThrow();
    expect(JSON.stringify(data)).toBe(before);
  });

  it('keeps refreshed episode window bounded while retaining matching progress', () => {
    const episodes = Array.from({ length: PODCAST_EPISODE_LIMIT }, (_, index) => ({
      guid: 'g-' + index,
      title: 'Episode ' + index,
    }));
    let data = addPodcastFeed(
      { version: 1, feeds: [] },
      'https://feeds.example.test/large.xml',
      { title: 'Large', episodes, truncated: false },
      100,
    );
    const feed = data.feeds[0]!;
    data = recordPodcastResume(data, { feedId: feed.id, guid: 'g-199', positionSeconds: 50 }, 200);
    const refreshed = refreshPodcastFeed(
      data,
      feed.id,
      {
        title: 'Large',
        episodes: [
          { guid: 'new', title: 'New latest' },
          { guid: 'g-199', title: 'Episode 199' },
        ],
        truncated: true,
      },
      300,
    );
    const nextFeed = refreshed.feeds[0]!;
    expect(nextFeed.episodes).toHaveLength(PODCAST_EPISODE_LIMIT);
    expect(nextFeed.episodes[0]).toMatchObject({
      guid: 'new',
      positionSeconds: 0,
      segments: [],
      finished: false,
    });
    expect(nextFeed.episodes[1]).toMatchObject({
      guid: 'g-199',
      positionSeconds: 50,
      updatedAt: 300,
    });
    expect(nextFeed.episodes.some((row) => row.guid === 'g-198')).toBe(false);
  });

  it('protects local listening history when a feed rolls over at the 200-episode cap', () => {
    const url = 'https://feeds.example.test/show.xml';
    const original = {
      title: 'Show',
      episodes: ['resume', 'segment', 'finished', 'unplayed'].map((guid) => ({
        guid,
        title: guid,
      })),
      truncated: false,
    };
    let data = addPodcastFeed({ version: 1, feeds: [] }, url, original, 1);
    const feedId = data.feeds[0]!.id;
    data = recordPodcastResume(data, { feedId, guid: 'resume', positionSeconds: 50 }, 2);
    data = recordPodcastSegment(data, { feedId, guid: 'segment', start: 1, end: 9 }, 3);
    data = finishPodcastEpisode(data, { feedId, guid: 'finished' }, 4);
    const episode = (i: number) => ({ guid: 'new-' + i, title: 'New ' + i });
    const rotated = {
      title: 'Show',
      episodes: Array.from({ length: PODCAST_EPISODE_LIMIT }, (_, i) => episode(i)),
      truncated: false,
    };
    for (const next of [
      refreshPodcastFeed(data, feedId, rotated, 5),
      addPodcastFeed(data, url, rotated, 5),
    ]) {
      const rows = next.feeds[0]!.episodes;
      expect(rows).toHaveLength(PODCAST_EPISODE_LIMIT);
      expect(rows[0]!.guid).toBe('new-0');
      expect(rows[196]!.guid).toBe('new-196');
      expect(rows.slice(-3)).toEqual(data.feeds[0]!.episodes.slice(0, 3));
      expect(rows.some((row) => row.guid === 'unplayed')).toBe(false);
      expect(new Set(rows.map((row) => row.guid)).size).toBe(PODCAST_EPISODE_LIMIT);
    }
  });

  it('never overwrites a full window of tracked episodes, even when a matching GUID moves last', () => {
    const url = 'https://feeds.example.test/full.xml';
    const episodes = Array.from({ length: PODCAST_EPISODE_LIMIT }, (_, i) => ({
      guid: 'old-' + i,
      title: 'Old ' + i,
    }));
    const initial = addPodcastFeed({ version: 1, feeds: [] }, url, { ...parsed(), episodes }, 1);
    const feed = initial.feeds[0]!;
    const state = {
      ...initial,
      feeds: [{ ...feed, episodes: feed.episodes.map((row) => ({ ...row, positionSeconds: 9 })) }],
    };
    const result = refreshPodcastFeed(
      state,
      feed.id,
      {
        ...parsed(),
        episodes: [
          { guid: 'new', title: 'New' },
          { guid: 'old-199', title: 'Renamed' },
        ],
      },
      2,
    );
    const rows = result.feeds[0]!.episodes;
    expect(rows).toHaveLength(PODCAST_EPISODE_LIMIT);
    expect(rows[0]).toMatchObject({ guid: 'old-199', title: 'Renamed', positionSeconds: 9 });
    expect(rows.every((row) => row.positionSeconds === 9)).toBe(true);
  });

  it('bounds feeds, episodes, segments and deletes feeds locally', () => {
    let data = state();
    const feed = data.feeds[0]!;
    for (let index = 1; index < PODCAST_FEED_LIMIT; index++) {
      data = addPodcastFeed(
        data,
        'https://feeds.example.test/show-' + index + '.xml',
        parsed('Show ' + index),
        100 + index,
      );
    }
    expect(data.feeds).toHaveLength(PODCAST_FEED_LIMIT);
    expect(() =>
      addPodcastFeed(data, 'https://feeds.example.test/extra.xml', parsed('Extra'), 500),
    ).toThrow();
    const tooMany = {
      title: 'Too many',
      episodes: Array.from({ length: PODCAST_EPISODE_LIMIT + 1 }, (_, index) => ({
        guid: 'g-' + index,
        title: 'Episode ' + index,
      })),
      truncated: false,
    };
    expect(() =>
      addPodcastFeed({ version: 1, feeds: [] }, 'https://feeds.example.test/a.xml', tooMany),
    ).toThrow();
    let segments = state();
    const segmentFeed = segments.feeds[0]!;
    for (let index = 0; index < PODCAST_SEGMENT_LIMIT; index++) {
      segments = recordPodcastSegment(
        segments,
        {
          feedId: segmentFeed.id,
          guid: 'episode-one',
          start: index * 2,
          end: index * 2 + 1,
        },
        100 + index,
      );
    }
    expect(segments.feeds[0]!.episodes[0]!.segments).toHaveLength(PODCAST_SEGMENT_LIMIT);
    expect(() =>
      recordPodcastSegment(
        segments,
        { feedId: segmentFeed.id, guid: 'episode-one', start: 500, end: 501 },
        1000,
      ),
    ).toThrow();
    const deleted = deletePodcastFeed(data, feed.id);
    expect(deleted.feeds).toHaveLength(PODCAST_FEED_LIMIT - 1);
    expect(deleted.feeds.some((row) => row.id === feed.id)).toBe(false);
  });

  it('rejects malformed stored data and conflicting identities', () => {
    const valid = state();
    const feed = valid.feeds[0]!;
    const episode = feed.episodes[0]!;
    expect(podcastFeedState(valid)).toEqual(valid);
    expect(() => podcastFeedState({ version: 1, feeds: 'bad' })).toThrow();
    expect(() =>
      podcastFeedState({
        version: 1,
        feeds: [feed, { ...feed, id: crypto.randomUUID() }],
      }),
    ).toThrow();
    expect(() =>
      podcastFeedState({
        version: 1,
        feeds: [{ ...feed, episodes: [episode, { ...episode }] }],
      }),
    ).toThrow();
    expect(() =>
      podcastFeedState({
        version: 1,
        feeds: [{ ...feed, episodes: [{ ...episode, positionSeconds: -1 }] }],
      }),
    ).toThrow();
    expect(() =>
      podcastFeedState({
        version: 1,
        feeds: [{ ...feed, episodes: [{ ...episode, finished: true }] }],
      }),
    ).toThrow();
    expect(() =>
      podcastFeedState({
        version: 1,
        feeds: [
          {
            ...feed,
            episodes: [
              {
                ...episode,
                segments: [
                  { start: 10, end: 20 },
                  { start: 15, end: 25 },
                ],
              },
            ],
          },
        ],
      }),
    ).toThrow();
    expect(() =>
      podcastFeedState({
        version: 1,
        feeds: [{ ...feed, episodes: [{ ...episode, guid: ' ' }] }],
      }),
    ).toThrow();
  });
});
