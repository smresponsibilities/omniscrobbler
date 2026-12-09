import { describe, expect, it } from 'vitest';
import { currentMusicSample } from './music-capture';
import { nowPlayingPayload } from './listenbrainz-delivery';
const sample = {
  videoId: 'abcdefghijk',
  title: 'Track',
  artist: 'Artist',
  position: 20,
  duration: 100,
  paused: false,
  at: 1000,
};
const state = (...samples: (typeof sample)[]) => ({
  version: 1,
  listens: [],
  sessions: Object.fromEntries(
    samples.map((last, i) => [i, { firstAt: 0, last, intervals: [], completed: false }]),
  ),
});
describe('transient music presence', () => {
  it('requires exactly one fresh active observation', () => {
    expect(currentMusicSample(state(sample), 1001)).toEqual(sample);
    expect(currentMusicSample(state(sample), 16001)).toBeUndefined();
    expect(currentMusicSample(state({ ...sample, paused: true }), 1001)).toBeUndefined();
    expect(currentMusicSample(state(sample, sample), 1001)).toBeUndefined();
    expect(currentMusicSample(state(sample), 999)).toBeUndefined();
  });
  it('never includes completion timestamp or history identity in playing_now', () => {
    expect(nowPlayingPayload(sample)).toEqual({
      listen_type: 'playing_now',
      payload: [{ track_metadata: { artist_name: 'Artist', track_name: 'Track' } }],
    });
    expect(() => nowPlayingPayload({ ...sample, paused: true })).toThrow();
  });
});
