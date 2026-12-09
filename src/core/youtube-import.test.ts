import { describe, expect, it } from 'vitest';
import { mergeYouTubeActivity, parseYouTubeActivity } from './youtube-import';

const entry = {
  header: 'YouTube',
  title: 'Watched A video',
  titleUrl: 'https://www.youtube.com/watch?v=abcdefghijk&private=secret',
  time: '2026-12-01T10:00:00.123456Z',
};

describe('YouTube Takeout activity', () => {
  it('retains only a video identity, display title and UTC timestamp', () => {
    const { rows, invalid } = parseYouTubeActivity(
      JSON.stringify([{ ...entry, subtitles: [{ name: 'Channel' }], secret: 'token' }]),
    );
    expect(invalid).toBe(0);
    expect(rows).toEqual([
      { videoId: 'abcdefghijk', title: 'A video', time: '2026-12-01T10:00:00.123456Z' },
    ]);
  });

  it('rejects ad markers, searches, spoofed domains and invalid dates', () => {
    const result = parseYouTubeActivity(
      JSON.stringify([
        { ...entry, details: [{ name: 'From Google Ads' }] },
        { ...entry, titleUrl: 'https://youtube.com/results?search_query=private' },
        { ...entry, titleUrl: 'https://youtube.com.evil.test/watch?v=abcdefghijk' },
        { ...entry, time: '2026-02-30T10:00:00Z' },
        { ...entry, titleUrl: 'https://www.youtube.com/watch?v=abcdefghijk&v=12345678901' },
      ]),
    );
    expect(result).toEqual({ rows: [], invalid: 5 });
  });

  it('deduplicates across imports without erasing separate repeat views', () => {
    const { rows } = parseYouTubeActivity(
      JSON.stringify([
        entry,
        { ...entry, titleUrl: 'https://youtu.be/abcdefghijk' },
        { ...entry, time: '2026-12-01T10:00:00.123457Z' },
      ]),
    );
    expect(rows).toHaveLength(2);
    expect(rows[0]?.time).toBe('2026-12-01T10:00:00.123457Z');
    expect(mergeYouTubeActivity(rows, rows).added).toBe(0);
  });

  it('accepts localized titles without guessing a translation', () => {
    const { rows } = parseYouTubeActivity(JSON.stringify([{ ...entry, title: 'Vidéo vue' }]));
    expect(rows[0]?.title).toBe('Vidéo vue');
  });

  it('rejects non-array exports and excessive input', () => {
    expect(() => parseYouTubeActivity('{}')).toThrow();
    expect(() => parseYouTubeActivity(' '.repeat(4 * 1024 * 1024 + 1))).toThrow();
  });
});
