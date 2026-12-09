import { describe, expect, it } from 'vitest';
import { playlistLinks } from './playlist-import';
describe('playlist export import', () => {
  it('extracts only video IDs from the documented schema and preserves first order', () => {
    const result = playlistLinks(
      'Video ID,Playlist Video Creation Timestamp\nabcdefghijk,2026-01-01T00:00:00Z\n12345678901,2026-01-02T00:00:00Z\nabcdefghijk,2026-01-03T00:00:00Z',
    );
    expect(result).toEqual({
      links:
        'https://www.youtube.com/watch?v=abcdefghijk\nhttps://www.youtube.com/watch?v=12345678901',
      unique: 2,
      duplicates: 1,
    });
  });
  it('rejects wrong headers or malformed rows without partial import', () => {
    expect(() => playlistLinks('Title,Date\nMovie,2026-01-01')).toThrow();
    expect(() => playlistLinks('Video Id,Time Added\nhttps://evil.test,2026-01-01')).toThrow();
  });
});
