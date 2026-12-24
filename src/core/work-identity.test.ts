import { describe, expect, it } from 'vitest';
import { canonicalLibraryLink, parseProviderLibraryKey } from './work-identity';
import type { LibraryWorkLink } from './journal';

const key = (kind: string, ids: [string, string | number][]) =>
  JSON.stringify(['provider', kind, ids.map(([name, id]) => [name, String(id)])]);

describe('stable work identity across changing provider-ID sets', () => {
  it('parses only provider identity keys with unique non-empty ids', () => {
    expect(
      parseProviderLibraryKey(
        key('movie', [
          ['tmdb', 2],
          ['imdb', 'tt1'],
        ]),
      ),
    ).toEqual({
      kind: 'movie',
      ids: { imdb: 'tt1', tmdb: '2' },
    });
    expect(parseProviderLibraryKey(JSON.stringify(['occurrence', 'event-1']))).toBeUndefined();
    expect(parseProviderLibraryKey('not-json')).toBeUndefined();
    expect(parseProviderLibraryKey(key('movie', [['tmdb', '']]))).toBeUndefined();
    expect(
      parseProviderLibraryKey(
        key('movie', [
          ['tmdb', '2'],
          ['tmdb', '3'],
        ]),
      ),
    ).toBeUndefined();
    expect(parseProviderLibraryKey(key('unknown', [['tmdb', '2']]))).toBeUndefined();
  });

  it('resolves a changed provider-ID set to the same work when one ID set contains the other', () => {
    const linked: LibraryWorkLink = {
      key: key('movie', [
        ['tmdb', 2],
        ['imdb', 'tt1'],
      ]),
      kind: 'movie',
      workId: 'work-a',
    };
    const links = [linked];
    expect(
      canonicalLibraryLink(
        links,
        key('movie', [
          ['tmdb', 2],
          ['imdb', 'tt1'],
          ['trakt', 9],
        ]),
      ),
    ).toEqual(linked);
    expect(canonicalLibraryLink(links, key('movie', [['tmdb', 2]]))).toEqual(linked);
    expect(
      canonicalLibraryLink(
        links,
        key('movie', [
          ['tmdb', 2],
          ['trakt', 9],
        ]),
      ),
    ).toBeUndefined();
  });

  it('prefers an exact key and rejects conflicts, unrelated kinds and ambiguity', () => {
    const exact: LibraryWorkLink = {
      key: key('show', [['tvdb', 5]]),
      kind: 'show',
      workId: 'work-b',
    };
    const broad: LibraryWorkLink = {
      key: key('show', [
        ['tvdb', 5],
        ['trakt', 7],
      ]),
      kind: 'show',
      workId: 'work-a',
    };
    expect(canonicalLibraryLink([broad, exact], exact.key)).toEqual(exact);
    expect(
      canonicalLibraryLink(
        [broad],
        key('movie', [
          ['tvdb', 5],
          ['trakt', 7],
        ]),
      ),
    ).toBeUndefined();
    expect(
      canonicalLibraryLink(
        [broad],
        key('show', [
          ['tvdb', 6],
          ['trakt', 7],
        ]),
      ),
    ).toBeUndefined();
    expect(canonicalLibraryLink([broad], key('show', [['imdb', 'tt3']]))).toBeUndefined();
    const otherWork: LibraryWorkLink = {
      key: key('show', [
        ['tvdb', 5],
        ['tmdb', 9],
      ]),
      kind: 'show',
      workId: 'work-c',
    };
    expect(
      canonicalLibraryLink(
        [broad, otherWork],
        key('show', [
          ['tvdb', 5],
          ['trakt', 7],
          ['tmdb', 9],
        ]),
      ),
    ).toBeUndefined();
    const narrow: LibraryWorkLink = {
      key: key('show', [['tvdb', 5]]),
      kind: 'show',
      workId: 'work-a',
    };
    expect(
      canonicalLibraryLink(
        [narrow, broad],
        key('show', [
          ['tvdb', 5],
          ['trakt', 7],
        ]),
      ),
    ).toEqual(broad);
  });
});
