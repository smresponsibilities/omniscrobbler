import { afterEach, describe, expect, it, vi } from 'vitest';
import { currentMusic, currentMusicSample } from './music-capture';
import { nowPlayingPayload } from './listenbrainz-delivery';
const fixture = vi.hoisted(() => ({ enabled: true, permitted: true, data: undefined as unknown }));
vi.mock('wxt/browser', () => ({
  browser: { permissions: { contains: async () => fixture.permitted } },
}));
vi.mock('./storage', () => ({
  get: async (key: string) =>
    key === 'settings' ? { musicCapture: fixture.enabled } : fixture.data,
}));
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
afterEach(() => {
  fixture.enabled = fixture.permitted = true;
  fixture.data = undefined;
});
describe('transient music presence', () => {
  it('requires exactly one fresh active observation', () => {
    expect(currentMusicSample(state(sample), 1001)).toEqual(sample);
    expect(currentMusicSample(state(sample), 16001)).toBeUndefined();
    expect(currentMusicSample(state({ ...sample, paused: true }), 1001)).toBeUndefined();
    expect(currentMusicSample(state(sample, sample), 1001)).toBeUndefined();
    expect(currentMusicSample(state(sample), 999)).toBeUndefined();
  });
  it('rejects malformed position or duration evidence', () => {
    for (const patch of [{ duration: NaN }, { duration: 30 }, { position: -1 }, { position: 101 }])
      expect(currentMusicSample(state({ ...sample, ...patch }), 1001)).toBeUndefined();
  });
  it('never exposes a cached current track after source permission or capture is disabled', async () => {
    const fresh = { ...sample, at: Date.now() };
    fixture.data = state(fresh);
    expect(await currentMusic()).toEqual(fresh);
    fixture.permitted = false;
    expect(await currentMusic()).toBeUndefined();
    fixture.permitted = true;
    fixture.enabled = false;
    expect(await currentMusic()).toBeUndefined();
  });
  it('never includes completion timestamp or history identity in playing_now', () => {
    expect(nowPlayingPayload(sample)).toEqual({
      listen_type: 'playing_now',
      payload: [{ track_metadata: { artist_name: 'Artist', track_name: 'Track' } }],
    });
    expect(() => nowPlayingPayload({ ...sample, paused: true })).toThrow();
  });
});
