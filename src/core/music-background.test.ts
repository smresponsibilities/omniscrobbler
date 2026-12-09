import { describe, expect, it } from 'vitest';
import { nextBackgroundListen } from './music-background';
import type { ObservedListen } from './music-observation';
const session = { started: 1000, last: 1000, attempts: 0, account: 'Alice' };
const row = (id: string, listenedAt: number): ObservedListen => ({
  id,
  listenedAt,
  title: 'Track',
  artist: 'Artist',
  videoId: 'abcdefghijk',
  duration: 100,
  observedSeconds: 50,
});
describe('restart-safe temporary background music', () => {
  it('excludes preauthorization and attempted listens', () => {
    expect(
      nextBackgroundListen(
        session,
        [row('old', 1000), row('new', 1100), row('later', 1200)],
        [{ id: 'new', account: 'Alice', outcome: 'accepted', at: 1300 }],
        1400,
      ),
    ).toEqual({ stop: false, row: row('later', 1200) });
  });
  it('paces overlapping alarm ticks and rejects non-integer timestamps', () => {
    const active = { ...session, attempts: 1, last: 2000 };
    const rows = [row('fractional', 1001.5), row('valid', 1500)];
    expect(nextBackgroundListen(active, rows, [], 16999)).toEqual({
      stop: false,
      row: undefined,
    });
    expect(nextBackgroundListen(active, rows, [], 17000)).toEqual({
      stop: false,
      row: row('valid', 1500),
    });
    expect(nextBackgroundListen({ ...active, attempts: 100 }, rows, [], 17000)).toEqual({
      stop: true,
    });
  });
  it('stops on interrupted claim, uncertain receipt, clock reversal, expiry or backlog', () => {
    expect(nextBackgroundListen({ ...session, pending: 'op' }, [], [], 2000)).toEqual({
      stop: true,
    });
    expect(
      nextBackgroundListen(
        session,
        [],
        [{ id: 'one', account: 'Alice', outcome: 'uncertain', at: 1500 }],
        2000,
      ),
    ).toEqual({ stop: true });
    expect(nextBackgroundListen(session, [], [], 999)).toEqual({ stop: true });
    expect(nextBackgroundListen(session, [], [], 1000 + 8 * 3600000)).toEqual({ stop: true });
    expect(
      nextBackgroundListen(
        session,
        Array.from({ length: 11 }, (_, i) => row(String(i), 1100 + i)),
        [],
        2000,
      ),
    ).toEqual({ stop: true });
  });
});
