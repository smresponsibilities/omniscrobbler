import { describe, expect, it } from 'vitest';
import { airingDue, airingWatches, nextWatch, type AiringWatch } from './airing-watch';
import { airingRetryAt } from './airing-schedule';
const now = 1800000000000;
const row: AiringWatch = {
  id: 1,
  title: 'Anime',
  token: 'one',
  nextCheck: 0,
  checkedAt: now - 1000,
  episode: { episode: 4, airingAt: now / 1000 },
};
describe('bounded airing watches', () => {
  it('respects global cooldown and per-title deadline', () => {
    const data = {
      version: 1 as const,
      nextRequest: 0,
      watches: [{ ...row, id: 2, token: 'two', nextCheck: now + 1 }, row],
    };
    expect(nextWatch(data, now)).toEqual(row);
    expect(nextWatch({ ...data, nextRequest: now + 1 }, now)).toBeUndefined();
    expect(() => airingWatches({ ...data, watches: [row, row] })).toThrow();
  });
  it('alerts only for fresh due episodes not previously alerted', () => {
    expect(airingDue(row, now)).toBe(true);
    expect(airingDue({ ...row, notifiedEpisode: 4 }, now)).toBe(false);
    expect(airingDue({ ...row, checkedAt: now - 25 * 3600000 }, now)).toBe(false);
    expect(airingDue({ ...row, error: true }, now)).toBe(false);
    expect(airingDue(row, now - 1)).toBe(false);
  });
  it('honors Retry-After and reset headers', () => {
    expect(airingRetryAt(new Headers({ 'Retry-After': '3600' }), now)).toBe(now + 3600000);
    expect(
      airingRetryAt(new Headers({ 'X-RateLimit-Reset': String(now / 1000 + 7200) }), now),
    ).toBe(now + 7200000);
    expect(airingRetryAt(new Headers(), now)).toBe(now + 900000);
  });
});
