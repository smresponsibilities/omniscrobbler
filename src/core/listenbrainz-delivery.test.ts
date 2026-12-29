import { describe, expect, it } from 'vitest';
import {
  listenPayload,
  rateLimitDelay,
  submitOutcome,
  tokenAccount,
} from './listenbrainz-delivery';
const row = {
  id: 'id',
  videoId: 'abcdefghijk',
  title: 'Track',
  artist: 'Artist',
  listenedAt: 1700000000123,
  duration: 100,
  observedSeconds: 50,
};
describe('ListenBrainz explicit delivery contract', () => {
  it('projects only artist, track and the original timestamp', () => {
    expect(listenPayload(row)).toEqual({
      listen_type: 'single',
      payload: [
        { listened_at: 1700000000, track_metadata: { artist_name: 'Artist', track_name: 'Track' } },
      ],
    });
    expect(() => listenPayload({ ...row, observedSeconds: 49 })).toThrow();
    expect(() => listenPayload({ ...row, listenedAt: Date.now() + 10000 })).toThrow();
  });
  it.each([
    [200, {}, undefined],
    [200, { 'X-RateLimit-Remaining': '4', 'X-RateLimit-Reset-In': '100' }, undefined],
    [200, { 'X-RateLimit-Remaining': '0', 'X-RateLimit-Reset-In': '30' }, 30000],
    [429, {}, 60000],
    [429, { 'X-RateLimit-Reset-In': '0' }, 1000],
    [429, { 'X-RateLimit-Reset-In': 'bad-token', 'Retry-After': '45' }, 45000],
    [429, { 'X-RateLimit-Reset-In': '15', 'Retry-After': '45' }, 45000],
    [429, { 'X-RateLimit-Reset-In': '999999999' }, 86400000],
  ] as const)('reads relative provider budget conservatively (%i %j)', (status, headers, delay) => {
    expect(rateLimitDelay({ status, headers: new Headers(headers) })).toBe(delay);
  });
  it('binds validated account and requires explicit acceptance', () => {
    expect(tokenAccount({ valid: true, user_name: 'alice' })).toBe('alice');
    expect(() => tokenAccount({ valid: false, user_name: 'alice' })).toThrow();
    expect(submitOutcome(200, { status: 'ok' })).toBe('accepted');
    expect(submitOutcome(200, {})).toBe('uncertain');
    expect(submitOutcome(503, {})).toBe('uncertain');
    expect(submitOutcome(429, {})).toBe('rejected');
  });
});
