import { expect, it, vi } from 'vitest';
import { customListenBrainzEndpoint, makeApprovedListenRequest } from './listenbrainz-custom';

it('normalizes Koito prefix and exact origin without /1/1', () => {
  for (const input of [
    'https://koito.example/music',
    'https://koito.example/music/apis/listenbrainz',
    'https://koito.example/music/apis/listenbrainz/1/',
  ]) {
    expect(customListenBrainzEndpoint(input, 'koito')).toEqual({
      apiRoot: 'https://koito.example/music/apis/listenbrainz/1',
      origin: 'https://koito.example',
      permission: 'https://koito.example/*',
    });
  }
});
it('rejects credentials, path ambiguity, cleartext remote, and official service bypass', () => {
  for (const value of [
    'https://me:key@koito.example',
    'https://koito.example/%2e%2e',
    'https://koito.example?a=1',
    'http://koito.example',
    'http://127.1',
    'https://api.listenbrainz.org',
  ]) {
    expect(() => customListenBrainzEndpoint(value, 'koito')).toThrow();
  }
});
it('constructs an exact-origin reviewed one-shot audio request, never a redirect', () => {
  const endpoint = customListenBrainzEndpoint('http://127.0.0.1:3811', 'koito');
  const guard = vi.fn(() => true);
  const sample = { kind: 'audio', artist: 'Artist', title: 'Track', listenedAtSec: 100 };
  expect(() =>
    makeApprovedListenRequest(endpoint, 'http://127.0.0.1:3812', 'safesecret', sample, guard),
  ).toThrow();
  expect(() =>
    makeApprovedListenRequest(
      endpoint,
      endpoint.origin,
      'safesecret',
      { ...sample, kind: 'movie' },
      guard,
    ),
  ).toThrow();
  expect(() =>
    makeApprovedListenRequest(endpoint, endpoint.origin, 'safesecret', sample, () => false),
  ).toThrow();
  const req = makeApprovedListenRequest(endpoint, endpoint.origin, 'safesecret', sample, guard);
  expect(req.url).toBe('http://127.0.0.1:3811/apis/listenbrainz/1/submit-listens');
  expect(req.redirect).toBe('error');
  expect(req.credentials).toBe('omit');
  expect(req.headers.get('Authorization')).toBe('Token safesecret');
  expect(req.headers.get('Referer')).toBeNull();
  expect(guard).toHaveBeenCalledOnce();
});
