import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { store } = vi.hoisted(() => ({ store: new Map<string, unknown>() }));

vi.mock('wxt/browser', async () => ({
  browser: { storage: (await import('../test/fake-storage')).fakeStorage(store) },
}));

import {
  PODCAST_FEEDS_KEY,
  addPodcastFeed,
  changePodcastFeeds,
  clearPodcastResume,
  deletePodcastSegment,
  editPodcastSegment,
  finishPodcastEpisode,
  listPodcastFeeds,
  recordPodcastResume,
  recordPodcastSegment,
} from './podcast-feeds';

const feedUrl = 'https://feeds.example.test/edit.xml';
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
  const episode = feed.episodes[0]!;
  data = recordPodcastSegment(
    data,
    { feedId: feed.id, guid: episode.guid, start: 0, end: 10 },
    200,
  );
  data = recordPodcastSegment(
    data,
    { feedId: feed.id, guid: episode.guid, start: 20, end: 30 },
    300,
  );
  data = recordPodcastSegment(
    data,
    { feedId: feed.id, guid: episode.guid, start: 40, end: 50 },
    400,
  );
  data = recordPodcastResume(
    data,
    { feedId: feed.id, guid: episode.guid, positionSeconds: 80 },
    500,
  );
  return data;
}

beforeEach(() => store.clear());
afterEach(() => {
  vi.unstubAllGlobals();
  store.clear();
});

describe('podcast progress editing', () => {
  it('edits and merges overlapping segments while preserving finished state', () => {
    let data = state();
    const feed = data.feeds[0]!;
    const guid = 'episode-one';
    data = finishPodcastEpisode(data, { feedId: feed.id, guid }, 600);
    const before = JSON.stringify(data);
    const edited = editPodcastSegment(
      data,
      { feedId: feed.id, guid, expected: { start: 0, end: 10 }, start: 15, end: 45 },
      700,
    );
    const episode = edited.feeds[0]!.episodes[0]!;
    expect(episode.segments).toEqual([{ start: 15, end: 50 }]);
    expect(episode).toMatchObject({
      positionSeconds: 80,
      finished: true,
      finishedAt: 600,
      updatedAt: 700,
    });
    expect(edited.feeds[0]!.episodes[1]).toEqual(data.feeds[0]!.episodes[1]);
    expect(() =>
      editPodcastSegment(data, {
        feedId: feed.id,
        guid,
        expected: { start: 70, end: 80 },
        start: 1,
        end: 2,
      }),
    ).toThrow();
    expect(() =>
      editPodcastSegment(data, {
        feedId: feed.id,
        guid,
        expected: { start: -1, end: 4 },
        start: 1,
        end: 2,
      }),
    ).toThrow();
    expect(() =>
      editPodcastSegment(data, {
        feedId: feed.id,
        guid,
        expected: { start: 0, end: 10 },
        start: 9,
        end: 9,
      }),
    ).toThrow();
    expect(() =>
      editPodcastSegment(
        data,
        { feedId: feed.id, guid: 'missing', expected: { start: 0, end: 10 }, start: 1, end: 2 },
        700,
      ),
    ).toThrow();
    expect(() =>
      editPodcastSegment(
        data,
        { feedId: feed.id, guid: 'episode-two', expected: { start: 0, end: 10 }, start: 1, end: 2 },
        700,
      ),
    ).toThrow();
    expect(JSON.stringify(data)).toBe(before);
  });

  it('never auto-completes from an edited unfinished segment', () => {
    let data = state();
    const feed = data.feeds[0]!;
    const guid = 'episode-two';
    data = recordPodcastSegment(data, { feedId: feed.id, guid, start: 0, end: 10 }, 600);
    data = editPodcastSegment(
      data,
      { feedId: feed.id, guid, expected: { start: 0, end: 10 }, start: 2, end: 8 },
      700,
    );
    const episode = data.feeds[0]!.episodes[1]!;
    expect(episode).toMatchObject({
      positionSeconds: 0,
      segments: [{ start: 2, end: 8 }],
      finished: false,
      updatedAt: 700,
    });
    expect(episode.finishedAt).toBeUndefined();
  });

  it('deletes one segment and preserves other progress and finished state', () => {
    let data = state();
    const feed = data.feeds[0]!;
    const guid = 'episode-one';
    data = finishPodcastEpisode(data, { feedId: feed.id, guid }, 600);
    const updated = deletePodcastSegment(
      data,
      { feedId: feed.id, guid, expected: { start: 20, end: 30 } },
      700,
    );
    const episode = updated.feeds[0]!.episodes[0]!;
    expect(episode.segments).toEqual([
      { start: 0, end: 10 },
      { start: 40, end: 50 },
    ]);
    expect(episode).toMatchObject({
      positionSeconds: 80,
      finished: true,
      finishedAt: 600,
      updatedAt: 700,
    });
    expect(() =>
      deletePodcastSegment(data, { feedId: feed.id, guid, expected: { start: 70, end: 80 } }, 700),
    ).toThrow();
    expect(() =>
      deletePodcastSegment(data, { feedId: feed.id, guid, expected: { start: -1, end: 4 } }, 700),
    ).toThrow();
    expect(() =>
      deletePodcastSegment(data, { feedId: 'missing', guid, expected: { start: 0, end: 10 } }, 700),
    ).toThrow();

    let second = recordPodcastSegment(
      data,
      { feedId: feed.id, guid: 'episode-two', start: 0, end: 10 },
      600,
    );
    second = deletePodcastSegment(
      second,
      { feedId: feed.id, guid: 'episode-two', expected: { start: 0, end: 10 } },
      700,
    );
    const empty = second.feeds[0]!.episodes[1]!;
    expect(empty.segments).toEqual([]);
    expect(empty.finished).toBe(false);
  });

  it('edits the same range when another tab deleted an earlier segment', async () => {
    const data = state();
    const feedId = data.feeds[0]!.id;
    const guid = 'episode-one';
    const original = { feedId, guid, expected: { start: 20, end: 30 } };
    store.set(PODCAST_FEEDS_KEY, data);
    await changePodcastFeeds((current) =>
      deletePodcastSegment(current, { feedId, guid, expected: { start: 0, end: 10 } }),
    );
    await changePodcastFeeds((current) =>
      editPodcastSegment(current, { ...original, start: 21, end: 31 }),
    );
    expect((await listPodcastFeeds()).feeds[0]!.episodes[0]!.segments).toEqual([
      { start: 21, end: 31 },
      { start: 40, end: 50 },
    ]);
  });

  it('rejects stale edits and deletes after another tab merges or replaces the target', async () => {
    const data = state();
    const feedId = data.feeds[0]!.id;
    const guid = 'episode-one';
    const original = { feedId, guid, expected: { start: 20, end: 30 } };
    store.set(PODCAST_FEEDS_KEY, data);
    await changePodcastFeeds((current) =>
      recordPodcastSegment(current, { feedId, guid, start: 15, end: 35 }),
    );
    const moved = await listPodcastFeeds();
    await expect(
      changePodcastFeeds((current) =>
        editPodcastSegment(current, { ...original, start: 22, end: 32 }),
      ),
    ).rejects.toThrow('That listened segment changed.');
    await expect(
      changePodcastFeeds((current) => deletePodcastSegment(current, original)),
    ).rejects.toThrow('That listened segment changed.');
    expect(await listPodcastFeeds()).toEqual(moved);
  });

  it('clears resume position without changing segments or finished state', () => {
    let data = state();
    const feed = data.feeds[0]!;
    const guid = 'episode-one';
    data = finishPodcastEpisode(data, { feedId: feed.id, guid }, 600);
    const cleared = clearPodcastResume(data, { feedId: feed.id, guid }, 700);
    const episode = cleared.feeds[0]!.episodes[0]!;
    expect(episode).toMatchObject({
      positionSeconds: 0,
      segments: [
        { start: 0, end: 10 },
        { start: 20, end: 30 },
        { start: 40, end: 50 },
      ],
      finished: true,
      finishedAt: 600,
      updatedAt: 700,
    });
    const second = recordPodcastResume(
      data,
      { feedId: feed.id, guid: 'episode-two', positionSeconds: 40 },
      650,
    );
    const clearedSecond = clearPodcastResume(second, { feedId: feed.id, guid: 'episode-two' }, 700);
    expect(clearedSecond.feeds[0]!.episodes[1]).toMatchObject({
      positionSeconds: 0,
      finished: false,
      updatedAt: 700,
    });
    expect(() => clearPodcastResume(data, { feedId: feed.id, guid: 'missing' }, 700)).toThrow();
  });

  it('persists edits through local storage without network or other keys', async () => {
    const initial = state();
    const feed = initial.feeds[0]!;
    const guid = 'episode-one';
    store.set(PODCAST_FEEDS_KEY, initial);
    const fetchImpl = vi.fn();
    vi.stubGlobal('fetch', fetchImpl);
    await changePodcastFeeds((state) =>
      editPodcastSegment(
        state,
        { feedId: feed.id, guid, expected: { start: 0, end: 10 }, start: 5, end: 25 },
        700,
      ),
    );
    const saved = await listPodcastFeeds();
    expect(saved.feeds[0]!.episodes[0]!.segments).toEqual([
      { start: 5, end: 30 },
      { start: 40, end: 50 },
    ]);
    expect(saved.feeds[0]!.episodes[0]!.finished).toBe(false);
    expect([...store.keys()]).toEqual([PODCAST_FEEDS_KEY]);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
