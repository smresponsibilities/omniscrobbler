import { beforeEach, describe, expect, it, vi } from 'vitest';

const { store } = vi.hoisted(() => ({
  store: new Map<string, unknown>(),
}));

vi.mock('wxt/browser', () => ({
  browser: {
    storage: {
      local: {
        async get(key: string) {
          return store.has(key) ? { [key]: store.get(key) } : {};
        },
        async set(entries: Record<string, unknown>) {
          for (const [key, value] of Object.entries(entries)) {
            store.set(key, value);
          }
        },
        async remove(key: string) {
          store.delete(key);
        },
      },
    },
  },
}));

import { resolveEvent } from './index';
import type { Backend, ResolvedMedia, ScrobbleEvent } from '../../types';

const GOOD = [
  {
    kind: 'anime',
    title: 'One Piece',
    year: 1999,
    ids: { anilist: 21 },
    confidence: 0.9,
    source: 'search',
  },
];

function fakeBackend(
  id: string,
  kinds: Array<'anime' | 'manga' | 'movie' | 'show'>,
  results: Array<unknown> | Error = [],
): Backend & { searches: string[] } {
  const searches: string[] = [];
  const self: Backend & { searches: string[] } = {
    id,
    supports: kinds,
    isConnected: () => Promise.resolve(true),
    connect: () => Promise.resolve(),
    disconnect: () => Promise.resolve(),
    async search(query: string) {
      searches.push(query);
      if (results instanceof Error) throw results;
      return results as never[];
    },
    scrobble: () => Promise.resolve(),
    searches,
  };
  return self;
}

function event(rawTitle: string): ScrobbleEvent {
  return {
    id: `evt-${rawTitle}`,
    state: {
      connectorId: 'generic-video',
      kind: 'anime',
      url: '',
      rawTitle,
      progress: 1,
      paused: false,
      capturedAt: 1,
    },
    status: 'queued',
    attempts: 0,
    delivered: {},
    createdAt: 1,
  };
}

beforeEach(() => store.clear());

describe('resolveEvent', () => {
  it('serves a cached resolution with zero network calls', async () => {
    const cached = {
      kind: 'anime',
      title: 'One Piece',
      ids: { anilist: 21 },
      confidence: 0.95,
      source: 'search',
    };
    store.set('resolve:generic-video:one piece ep 12', cached);
    const backend = fakeBackend('anilist', ['anime'], []);
    const result = await resolveEvent(event('One Piece EP 12'), { candidates: [backend] });
    expect(result.resolved).toEqual(cached);
    expect(backend.searches).toHaveLength(0);
  });

  it('prefers a user alias over everything else', async () => {
    const alias = {
      kind: 'anime',
      title: 'Alias Title',
      ids: { anilist: 7 },
      confidence: 1,
      source: 'user',
    };
    store.set('alias:weird raw title', alias);
    const backend = fakeBackend('anilist', ['anime'], []);
    const result = await resolveEvent(event('Weird Raw Title'), { candidates: [backend] });
    expect(result.resolved).toEqual(alias);
    expect(backend.searches).toHaveLength(0);
  });

  it('searches with the cleaned title, not the raw one', async () => {
    const backend = fakeBackend('anilist', ['anime'], GOOD);
    await resolveEvent(event('One Piece Episode 12 Watch Online Free'), {
      candidates: [backend],
    });
    expect(backend.searches).toEqual(['One Piece']);
  });

  it('uses the first connected candidate supporting the kind, never all of them', async () => {
    const first = fakeBackend('anilist', ['anime'], []);
    const second = fakeBackend('mal', ['anime'], []);
    await resolveEvent(event('One Piece'), { candidates: [first, second] });
    expect(first.searches).toHaveLength(1);
    expect(second.searches).toHaveLength(0);
  });

  it('skips a disconnected candidate in favor of the next supporting one', async () => {
    const offline = fakeBackend('anilist', ['anime'], []);
    offline.isConnected = () => Promise.resolve(false);
    const online = fakeBackend('mal', ['anime'], GOOD);
    const result = await resolveEvent(event('One Piece'), { candidates: [offline, online] });
    expect(result.resolved?.ids.anilist).toBe(21);
  });

  it('high-confidence results are returned and cached for next time', async () => {
    const backend = fakeBackend('anilist', ['anime'], GOOD);
    await resolveEvent(event('One Piece'), { candidates: [backend] });
    expect(store.has('resolve:generic-video:one piece')).toBe(true);
    expect((await import('./index')).CONFIDENCE_BAR).toBe(0.85);
  });

  it('low-confidence titles produce no delivery and exactly one confirmation record', async () => {
    const backend = fakeBackend(
      'anilist',
      ['anime'],
      [
        {
          kind: 'anime',
          title: 'Completely Different Show Name Here',
          ids: { anilist: 999 },
          confidence: 0,
          source: 'search',
        },
      ],
    );
    store.set('history', [event('Obscure Thing')]);
    const e = event('Obscure Thing');
    const result = await resolveEvent(e, { candidates: [backend] });
    expect(result.resolved).toBeUndefined();
    expect(result.needsConfirmation).toBe(true);
    // One confirmation record, not a new one per retry.
    await resolveEvent(e, { candidates: [backend] });
    const history = store.get('history') as ScrobbleEvent[];
    const pending = history.filter((entry) => entry.status === 'needs-confirmation');
    expect(pending).toHaveLength(1);
  });

  it('attaches the optional tie-breaker pick to the confirmation record, capped below the bar', async () => {
    const backend = fakeBackend(
      'anilist',
      ['anime'],
      [
        {
          kind: 'anime',
          title: 'Second Best Guess',
          ids: { anilist: 5 },
          confidence: 0,
          source: 'search',
        },
      ],
    );
    const rank = vi.fn(async (): Promise<ResolvedMedia> => ({
      kind: 'anime',
      title: 'Second Best Guess',
      ids: { anilist: 5 },
      confidence: 0.84,
      source: 'llm',
    }));
    const result = await resolveEvent(event('Obscure Thing'), { candidates: [backend], rank });

    expect(rank).toHaveBeenCalledTimes(1);
    expect(result.needsConfirmation).toBe(true);
    expect(result.resolved).toBeUndefined();
    const [pending] = (store.get('history') as ScrobbleEvent[]).filter(
      (entry) => entry.status === 'needs-confirmation',
    );
    expect(pending?.resolved?.source).toBe('llm');
    expect(pending?.resolved?.confidence).toBeLessThan(0.85);
  });

  it('still records exactly one confirmation when the tie-breaker has no answer', async () => {
    const backend = fakeBackend(
      'anilist',
      ['anime'],
      [
        {
          kind: 'anime',
          title: 'Nothing Like It',
          ids: { anilist: 1 },
          confidence: 0,
          source: 'search',
        },
      ],
    );
    const result = await resolveEvent(event('Obscure Thing'), {
      candidates: [backend],
      rank: async () => undefined,
    });
    expect(result.needsConfirmation).toBe(true);
    const pending = (store.get('history') as ScrobbleEvent[]).filter(
      (entry) => entry.status === 'needs-confirmation',
    );
    expect(pending).toHaveLength(1);
    expect(pending[0]?.resolved).toBeUndefined();
  });

  it('never asks a delivery-only backend to search', async () => {
    const webhook = { ...fakeBackend('webhook', ['anime'], []), needsResolution: false };
    const anilist = fakeBackend('anilist', ['anime'], GOOD);
    const result = await resolveEvent(event('One Piece'), { candidates: [webhook, anilist] });
    expect(webhook.searches).toHaveLength(0);
    expect(anilist.searches).toHaveLength(1);
    expect(result.resolved?.ids.anilist).toBe(21);
  });

  it('asks nothing and reports no confirmation when only delivery-only backends are connected', async () => {
    const webhook = { ...fakeBackend('webhook', ['anime'], []), needsResolution: false };
    const result = await resolveEvent(event('One Piece'), { candidates: [webhook] });
    expect(result.resolved).toBeUndefined();
    expect(result.needsConfirmation).toBe(false);
    expect(store.get('history')).toBeUndefined();
  });

  it('returns nothing when no connected candidate supports the kind', async () => {
    const backend = fakeBackend('trakt', ['movie'], []);
    const result = await resolveEvent(event('One Piece'), { candidates: [backend] });
    expect(result.resolved).toBeUndefined();
    expect(result.needsConfirmation).toBe(false);
  });
});
