import { describe, expect, it } from 'vitest';
import { mergeListens, parseListenbrainz } from './listenbrainz-import';

const listen = {
  listened_at: 1700000000,
  inserted_at: 1700000010,
  recording_msid: '01234567-89ab-cdef-0123-456789abcdef',
  track_metadata: {
    artist_name: 'Artist',
    track_name: 'Track',
    release_name: 'Album',
    additional_info: { origin_url: 'https://example.com/?secret=token' },
  },
  user_name: 'private',
};
describe('ListenBrainz archive import', () => {
  it('retains only allowed fields from documented monthly JSONL rows', () => {
    const result = parseListenbrainz(JSON.stringify(listen));
    expect(result.rows).toEqual([
      {
        listenedAt: 1700000000,
        artist: 'Artist',
        track: 'Track',
        release: 'Album',
        recordingMsid: listen.recording_msid,
      },
    ]);
    expect(JSON.stringify(result)).not.toContain('secret');
    expect(JSON.stringify(result)).not.toContain('private');
  });
  it('deduplicates exact repeats but preserves separately timed listens', () => {
    const result = parseListenbrainz(
      [listen, listen, { ...listen, listened_at: 1700000001 }]
        .map((row) => JSON.stringify(row))
        .join('\n'),
    );
    expect(result.rows).toHaveLength(2);
    expect(result.duplicates).toBe(1);
    expect(mergeListens(result.rows, result.rows).added).toBe(0);
  });
  it('skips malformed rows, missing timestamps and playing-now records', () => {
    const result = parseListenbrainz(
      [
        '{',
        JSON.stringify({ ...listen, listened_at: -1 }),
        JSON.stringify({ ...listen, playing_now: true }),
        JSON.stringify(listen),
      ].join('\n'),
    );
    expect(result.skipped).toBe(3);
    expect(result.rows).toHaveLength(1);
  });
  it('enforces file bounds before parsing', () => {
    expect(() => parseListenbrainz(' '.repeat(4 * 1024 * 1024 + 1))).toThrow();
  });
});
