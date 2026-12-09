import { describe, expect, it } from 'vitest';
import { sourceMediaKey } from './media-identity';

describe('stable source media identity', () => {
  it('ignores YouTube playback query changes but distinguishes two video IDs', () => {
    const state = { connectorId: 'youtube', kind: 'movie' as const };
    const key = (url: string) => sourceMediaKey({ ...state, url });
    expect(key('https://www.youtube.com/watch?v=abc&t=20')).toBe(
      key('https://m.youtube.com/watch?v=abc'),
    );
    expect(key('https://www.youtube.com/watch?v=abc')).not.toBe(
      key('https://www.youtube.com/watch?v=xyz'),
    );
    expect(key('https://youtube.com.invalid/watch?v=abc')).toBeUndefined();
  });

  it('normalizes Webtoons numeric IDs but refuses ambiguous and zero identifiers', () => {
    const key = (url: string) =>
      sourceMediaKey({ connectorId: 'webtoons', kind: 'manga', url });
    const base = 'https://www.webtoons.com/en/fantasy/example/episode-2/viewer';
    expect(key(base + '?title_no=00012&episode_no=002')).toBe('source:webtoons:manga:12:2');
    expect(key(base + '?episode_no=2&title_no=12&tracking=x')).toBe(
      key(base + '?title_no=12&episode_no=2'),
    );
    expect(key(base + '?title_no=12&episode_no=2&episode_no=3')).toBeUndefined();
    expect(key(base + '?title_no=12&episode_no=0')).toBeUndefined();
    expect(key(base + '?title_no=12&title_no=13&episode_no=2')).toBeUndefined();
  });

  it('rejects malformed UUIDs, credentials and non-web source schemes', () => {
    const state = { connectorId: 'mangadex', kind: 'manga' as const };
    const key = (url: string) => sourceMediaKey({ ...state, url });
    const chapter = '/chapter/12345678-1234-1234-1234-123456789abc';
    expect(key('https://mangadex.org' + chapter.toUpperCase().replace('/CHAPTER/', '/chapter/'))).toBe(
      key('https://mangadex.org' + chapter),
    );
    expect(key('https://mangadex.org/chapter/' + '-'.repeat(36))).toBeUndefined();
    expect(key('https://user:pass@mangadex.org' + chapter)).toBeUndefined();
    expect(key('ftp://mangadex.org' + chapter)).toBeUndefined();
  });

  it('keeps MangaDex page changes within a chapter and separates same-title specials', () => {
    const state = { connectorId: 'mangadex', kind: 'manga' as const };
    const base = 'https://mangadex.org/chapter/12345678-1234-1234-1234-123456789abc';
    expect(sourceMediaKey({ ...state, url: base + '/1' })).toBe(
      sourceMediaKey({ ...state, url: base + '/79' }),
    );
    expect(sourceMediaKey({ ...state, url: base })).not.toBe(
      sourceMediaKey({
        ...state,
        url: 'https://mangadex.org/chapter/22345678-1234-1234-1234-123456789abc',
      }),
    );
  });
});
