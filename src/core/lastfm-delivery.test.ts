import { describe, expect, it } from 'vitest';
import {
  lastfmMd5,
  signedForm,
  parseLastfmSession,
  lastfmOutcome,
  scrobbleForm,
} from './lastfm-delivery';
describe('Last.fm signed explicit delivery', () => {
  it('matches standard MD5 vectors, including multi-block UTF-8', () => {
    expect(lastfmMd5('')).toBe('d41d8cd98f00b204e9800998ecf8427e');
    expect(lastfmMd5('abc')).toBe('900150983cd24fb0d6963f7d28e17f72');
    expect(lastfmMd5('1234567890'.repeat(8))).toBe('57edf4a22be3c955ac49da2e2107b67a');
    expect(lastfmMd5('😀')).toBe('2a02eac39d716a70ecf37579185927b6');
  });
  it('signs sorted raw parameters and excludes response format', () => {
    const secret = 'a'.repeat(32);
    const a = signedForm({ method: 'track.scrobble', artist: 'A & B', format: 'xml' }, secret);
    expect(a.get('api_sig')).toBe(lastfmMd5('artistA & Bmethodtrack.scrobble' + secret));
    expect(a.get('format')).toBe('json');
    expect(a.toString()).not.toContain(secret);
  });
  it('checks the session and explicit per-track outcome', () => {
    expect(parseLastfmSession({ session: { name: 'User', key: 'b'.repeat(32) } }).name).toBe(
      'User',
    );
    expect(() => parseLastfmSession({ session: { name: 'User' } })).toThrow();
    expect(
      lastfmOutcome(200, {
        scrobbles: {
          '@attr': { accepted: 1, ignored: 0 },
          scrobble: { ignoredMessage: { code: '0' } },
        },
      }),
    ).toBe('accepted');
    expect(
      lastfmOutcome(200, {
        scrobbles: {
          '@attr': { accepted: 0, ignored: 1 },
          scrobble: { ignoredMessage: { code: '3' } },
        },
      }),
    ).toBe('rejected');
    expect(lastfmOutcome(200, {})).toBe('uncertain');
    const row = {
      id: 'one',
      videoId: 'abcdefghijk',
      title: 'Track',
      artist: 'Artist',
      listenedAt: 1700000000123,
      observedSeconds: 50,
      duration: 100,
    };
    const form = scrobbleForm(row, 'a'.repeat(32), 'b'.repeat(32), {
      name: 'User',
      key: 'c'.repeat(32),
    });
    expect(form.get('timestamp')).toBe('1700000000');
    expect(form.get('track')).toBe('Track');
  });
});
