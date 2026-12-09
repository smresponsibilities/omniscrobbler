import { describe, expect, it } from 'vitest';
import { musicId, musicStep, type MusicSample } from './music-observation';
const sample: MusicSample = {
  videoId: 'abcdefghijk',
  title: 'Track',
  artist: 'Artist',
  position: 0,
  duration: 100,
  paused: false,
  at: 1000,
};
describe('local music evidence', () => {
  it('accepts only exact YouTube Music watch IDs', () => {
    expect(musicId('https://music.youtube.com/watch?v=abcdefghijk')).toBe('abcdefghijk');
    expect(musicId('https://www.youtube.com/watch?v=abcdefghijk')).toBeUndefined();
    expect(musicId('https://music.youtube.com.evil.test/watch?v=abcdefghijk')).toBeUndefined();
  });
  it('requires actual observed intervals, ignores seeks and paused samples', () => {
    let state = musicStep(undefined, sample, 'session');
    state = musicStep(state.session, { ...sample, position: 80, at: 11000 }, 'session');
    expect(state.listen).toBeUndefined();
    state = musicStep(
      state.session,
      { ...sample, position: 90, at: 21000, paused: true },
      'session',
    );
    expect(state.session.intervals).toEqual([]);
    state = musicStep(undefined, sample, 'new');
    for (let i = 1; i <= 5; i++)
      state = musicStep(
        state.session,
        { ...sample, position: i * 10, at: 1000 + i * 10000 },
        'new',
      );
    expect(state.listen?.observedSeconds).toBe(50);
    expect(
      musicStep(state.session, { ...sample, position: 60, at: 61000 }, 'new').listen,
    ).toBeUndefined();
  });
  it('does not carry evidence across metadata or duration changes', () => {
    const prior = musicStep(undefined, sample, 'session').session;
    const next = musicStep(
      prior,
      { ...sample, title: 'Other', position: 90, at: 11000 },
      'session',
    );
    expect(next.session.intervals).toEqual([]);
    expect(next.listen).toBeUndefined();
  });
});
