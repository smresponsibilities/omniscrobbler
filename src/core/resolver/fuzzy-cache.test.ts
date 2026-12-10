import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LedgerDatabase } from '../ledger/database';
import type { Candidate, Lookup, ResolverImplementation } from './resolver-contract';

const modules = import.meta.glob<ResolverImplementation>('./fuzzy-engine.ts', { eager: true });

function api() {
  const module = modules['./fuzzy-engine.ts'];
  if (!module) throw new Error('CS-105 red-first: missing fuzzy-engine.ts');
  return module;
}

let database: LedgerDatabase;
let now: number;
const search = vi.fn(async (_lookup: Lookup): Promise<Candidate[]> => []);
const diagnostic = vi.fn();
const query: Lookup = { site: 'fixture', kind: 'movie', title: 'Amélie', year: 2001 };

function candidate(key: string, title = 'Amélie', year = 2001): Candidate {
  return {
    key,
    media: {
      title,
      kind: 'movie',
      year,
      ids: { tmdb: key },
      confidence: 1,
      source: 'search',
    },
  };
}

function engine(capacity = 3) {
  return api().createResolver({ database, now: () => now, capacity, search, diagnostic });
}

beforeEach(() => {
  database = new LedgerDatabase(new IDBFactory());
  now = 100;
  search.mockClear();
  diagnostic.mockClear();
});

afterEach(() => database.close());

describe('CS-105 local identity graph', () => {
  it('clears remembered pins and cached candidates without a remote lookup', async () => {
    const resolver = engine();
    const row = candidate('a');
    await resolver.remember(row);
    await resolver.pin({ lookup: query, candidate: row });
    expect(await resolver.exportPins()).toHaveLength(1);
    await resolver.clearMatches();
    expect(await resolver.exportPins()).toEqual([]);
    expect(await resolver.byId('tmdb', 'a')).toEqual([]);
    expect(search).not.toHaveBeenCalled();
  });

  it('indexes every supported ID namespace without dropping identities', async () => {
    const resolver = engine();
    const row = candidate('a');
    row.media.ids = {
      tmdb: 1,
      imdb: 'tt1',
      tvdb: 2,
      trakt: 3,
      simkl: 4,
      anilist: 5,
      mal: 6,
      kitsu: 7,
      mangadex: 'm1',
      neodb: 'n1',
      hardcover: 8,
    };
    await resolver.remember(row);
    for (const key of Object.keys(row.media.ids) as (keyof typeof row.media.ids)[]) {
      const id = row.media.ids[key];
      if (id === undefined) throw new Error('missing fixture ID');
      expect(await resolver.byId(key, id)).toEqual([row]);
    }
  });

  it('persists aliases and IDs across reopening', async () => {
    const resolver = engine();
    const row = candidate('a', 'Le Fabuleux Destin');
    row.media.synonyms = ['Amélie'];
    await resolver.remember(row);
    database.close();
    expect(await engine().resolve(query)).toMatchObject({ status: 'hit', media: row.media });
    expect(search).not.toHaveBeenCalled();
  });

  it('evicts least recently used candidates without evicting a refreshed entry', async () => {
    const resolver = engine(2);
    await resolver.remember(candidate('a'));
    now++;
    await resolver.remember(candidate('b', 'Other'));
    now++;
    await resolver.resolve(query);
    now++;
    await resolver.remember(candidate('c', 'Third'));
    expect(await resolver.byId('tmdb', 'b')).toEqual([]);
    expect(await resolver.byId('tmdb', 'a')).toHaveLength(1);
  });

  it('isolates exact ID keys and handles supplementary Unicode', async () => {
    const resolver = engine();
    await resolver.remember(candidate('𠮷'));
    await resolver.remember(candidate('𠮷a'));
    expect(await resolver.byId('tmdb', '𠮷')).toEqual([candidate('𠮷')]);
  });
});

describe('CS-105 deterministic ambiguity', () => {
  it('normalizes compatibility forms and accents', () => {
    expect(api().normalize(' Ａｍéｌｉｅ ')).toBe('amelie');
  });

  it('scores typo matches above unrelated titles deterministically', () => {
    const a = api();
    expect(a.score('amelie', 'ameli')).toBeGreaterThan(a.score('amelie', 'alien'));
    expect(a.score('amelie', 'amelie')).toBe(1);
    expect(a.score('amelie', 'ameli')).toBe(a.score('amelie', 'ameli'));
  });

  it('does not bind equally plausible distinct IDs or call the network', async () => {
    const resolver = engine();
    await resolver.remember(candidate('a'));
    await resolver.remember(candidate('b'));
    expect(await resolver.resolve(query)).toEqual({ status: 'ambiguous' });
    expect(diagnostic).toHaveBeenCalledExactlyOnceWith('ambiguous');
    expect(search).not.toHaveBeenCalled();
  });

  it('excludes a conflicting known year', async () => {
    const resolver = engine();
    await resolver.remember(candidate('wrong', 'Amélie', 2020));
    await resolver.remember(candidate('right'));
    expect(await resolver.resolve(query)).toMatchObject({
      status: 'hit',
      media: { ids: { tmdb: 'right' } },
    });
  });

  it('excludes a conflicting known episode', async () => {
    const resolver = engine();
    const a = { ...candidate('a'), episode: 1 };
    const b = { ...candidate('b'), episode: 2 };
    await resolver.remember(a);
    await resolver.remember(b);
    expect(await resolver.resolve({ ...query, episode: 2 })).toMatchObject({
      status: 'hit',
      media: { ids: { tmdb: 'b' } },
    });
  });
});

describe('CS-105 pins and offline resolution', () => {
  it('gives a persistent normalized scoped pin precedence over competing cache entries', async () => {
    const resolver = engine();
    await resolver.remember(candidate('a'));
    await resolver.remember(candidate('b'));
    await resolver.pin({ lookup: query, candidate: candidate('b') });
    database.close();
    expect(await engine().resolve({ ...query, title: 'AMELIE' })).toMatchObject({
      status: 'hit',
      source: 'pin',
      media: { ids: { tmdb: 'b' } },
    });
    expect(await engine().resolve({ ...query, site: 'other' })).toEqual({ status: 'ambiguous' });
    expect(search).not.toHaveBeenCalled();
  });

  it('round-trips exported pins and invalidates the override on unpin', async () => {
    const resolver = engine();
    await resolver.remember(candidate('a'));
    await resolver.pin({ lookup: query, candidate: candidate('b') });
    const pins = await resolver.exportPins();
    await resolver.unpin(query);
    expect(await resolver.resolve(query)).toMatchObject({ media: { ids: { tmdb: 'a' } } });
    await resolver.importPins(pins);
    expect(await resolver.resolve(query)).toMatchObject({ source: 'pin' });
  });

  it('uses no search on a cache hit', async () => {
    const resolver = engine();
    await resolver.remember(candidate('a'));
    expect(await resolver.resolve(query)).toMatchObject({ status: 'hit', source: 'cache' });
    expect(search).not.toHaveBeenCalled();
  });

  it('allows lookup on a genuine miss but never fabricates an ID', async () => {
    expect(await engine().resolve(query)).toEqual({ status: 'miss' });
    expect(search).toHaveBeenCalledExactlyOnceWith(query);
  });
});
