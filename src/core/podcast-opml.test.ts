import { DOMParser } from 'linkedom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  OPML_IMPORT_BYTES,
  PODCAST_FEED_LIMIT,
  addPodcastFeed,
  previewOpmlImport,
  recordPodcastResume,
  recordPodcastSegment,
} from './podcast-feeds';

const opml = (outlines: string[]) =>
  '<?xml version="1.0"?><opml version="2.0"><head><title>Podcasts</title></head><body>' +
  outlines.join('') +
  '</body></opml>';

const parsedFeed = {
  title: 'Show',
  episodes: [
    { guid: 'episode-one', title: 'First episode' },
    { guid: 'episode-two', title: 'Second episode' },
  ],
  truncated: false,
};

function existingState() {
  let data = addPodcastFeed(
    { version: 1, feeds: [] },
    'https://feeds.example.test/existing.xml',
    parsedFeed,
    100,
  );
  const feed = data.feeds[0]!;
  data = recordPodcastResume(
    data,
    { feedId: feed.id, guid: 'episode-one', positionSeconds: 40 },
    200,
  );
  data = recordPodcastSegment(
    data,
    { feedId: feed.id, guid: 'episode-one', start: 0, end: 30 },
    300,
  );
  return data;
}

beforeEach(() => vi.stubGlobal('DOMParser', DOMParser));
afterEach(() => vi.unstubAllGlobals());

describe('OPML podcast subscription preview', () => {
  it('lists valid new feed URLs and skips duplicates, existing feeds and malformed entries', () => {
    const data = existingState();
    const before = JSON.stringify(data);
    const preview = previewOpmlImport(
      data,
      opml([
        '<outline text="New A" xmlUrl="https://feeds.example.test/new-a.xml"/>',
        '<outline text="Folder">',
        '<outline text="New B" xmlUrl="https://feeds.example.test/new-b.xml"/>',
        '</outline>',
        '<outline text="Duplicate A" xmlUrl="https://feeds.example.test/new-a.xml"/>',
        '<outline text="Existing" xmlUrl="https://feeds.example.test/existing.xml"/>',
        '<outline text="Bad protocol" xmlUrl="ftp://feeds.example.test/bad.xml"/>',
        '<outline text="Empty" xmlUrl=""/>',
      ]),
    );
    expect(preview).toEqual({
      urls: [
        'https://feeds.example.test/new-a.xml',
        'https://feeds.example.test/new-b.xml',
      ],
      duplicates: 2,
      malformed: 2,
      limitSkipped: 0,
    });
    expect(JSON.stringify(data)).toBe(before);
    const next = addPodcastFeed(
      data,
      preview.urls[0]!,
      { ...parsedFeed, title: 'New A' },
      400,
    );
    expect(next.feeds[0]).toEqual(data.feeds[0]);
    expect(next.feeds).toHaveLength(2);
  });

  it('respects the feed cap without touching existing feeds or GUID progress', () => {
    let data = existingState();
    for (let index = 1; index < PODCAST_FEED_LIMIT - 1; index++) {
      data = addPodcastFeed(
        data,
        'https://feeds.example.test/feed-' + index + '.xml',
        { ...parsedFeed, title: 'Feed ' + index },
        100 + index,
      );
    }
    const before = JSON.stringify(data);
    const preview = previewOpmlImport(
      data,
      opml([
        '<outline text="Over one" xmlUrl="https://feeds.example.test/over-1.xml"/>',
        '<outline text="Over two" xmlUrl="https://feeds.example.test/over-2.xml"/>',
        '<outline text="Over three" xmlUrl="https://feeds.example.test/over-3.xml"/>',
      ]),
    );
    expect(preview.urls).toEqual(['https://feeds.example.test/over-1.xml']);
    expect(preview.limitSkipped).toBe(2);
    expect(JSON.stringify(data)).toBe(before);
  });

  it('rejects invalid or oversized OPML files', () => {
    const data = existingState();
    expect(() => previewOpmlImport(data, '')).toThrow();
    expect(() => previewOpmlImport(data, '<rss></rss>')).toThrow();
    expect(() => previewOpmlImport(data, '<opml></opml>')).toThrow();
    expect(() =>
      previewOpmlImport(data, ' '.repeat(OPML_IMPORT_BYTES + 1)),
    ).toThrow();
    expect(previewOpmlImport(data, opml([]))).toEqual({
      urls: [],
      duplicates: 0,
      malformed: 0,
      limitSkipped: 0,
    });
  });
});
