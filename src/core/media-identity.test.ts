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
