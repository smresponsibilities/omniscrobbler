import { beforeEach, describe, expect, it, vi } from 'vitest';

const { store } = vi.hoisted(() => ({
  store: new Map<string, unknown>(),
}));

vi.mock('wxt/browser', async () => ({
  browser: {
    storage: (await import('../test/fake-storage')).fakeStorage(store),
  },
}));

import {
  confirmChoice,
  discardAsNotMedia,
  getCorrection,
  listPending,
  saveCorrection,
} from './confirmation';
import { resolveEvent } from './resolver/index';
import type { Backend, ResolvedMedia, ScrobbleEvent } from '../types';

function event(id: string, rawTitle = id): ScrobbleEvent {
  return {
    id,
    state: {
      connectorId: 'generic-video',
      kind: 'anime',
      url: '',
      rawTitle,
      progress: 1,
      paused: false,
      capturedAt: 1,
    },
    status: 'needs-confirmation',
    attempts: 0,
    delivered: {},
    createdAt: 1,
  };
}

beforeEach(() => store.clear());

describe('listPending', () => {
  it('returns only needs-confirmation events', async () => {
    store.set('history', [{ ...event('a'), status: 'queued' }, event('b'), event('c')]);
    expect((await listPending()).map((e) => e.id)).toEqual(['b', 'c']);
  });
});

describe('confirmChoice', () => {
  it('writes an alias, queues the event, and updates history', async () => {
    const e = event('x');
    store.set('history', [e]);
    // Annotated so `kind` stays MediaKind instead of widening to string.
    const choice: ResolvedMedia = {
      kind: 'anime',
      title: 'Real Title',
      ids: { anilist: 21 },
      confidence: 1,
      source: 'search',
    };
    await confirmChoice(e, choice);
    expect(store.get('alias:anime:x:generic-video')).toMatchObject({
      title: 'Real Title',
      source: 'user',
    });
    expect((store.get('queue') as ScrobbleEvent[])[0]?.id).toBe('x');
    expect((store.get('history') as ScrobbleEvent[])[0]?.status).toBe('queued');
  });

  it('makes the next occurrence of the same title resolve without prompting', async () => {
    const e = event('y');
    store.set('history', [e]);
    await confirmChoice(e, {
      kind: 'anime',
      title: 'Known Anime',
      ids: { anilist: 5 },
      confidence: 1,
      source: 'search' as const,
    });
    const backend = fakeBackend();
    const result = await resolveEvent(event('y'), { candidates: [backend] });
    expect(result.resolved?.title).toBe('Known Anime');
    expect(result.needsConfirmation).toBe(false);
    expect(backend.searches).toHaveLength(0);
  });

  function fakeBackend(): Backend & { searches: string[] } {
    return {
      id: 'anilist',
      supports: ['anime'],
      isConnected: () => Promise.resolve(true),
      connect: () => Promise.resolve(),
      disconnect: () => Promise.resolve(),
      search: async () => [],
      scrobble: () => Promise.resolve(),
      searches: [],
    };
  }
});

describe('discardAsNotMedia', () => {
  it('removes the pending event and remembers the decision for the title', async () => {
    const e = event('z', 'Some Junk');
    store.set('history', [e]);
    await discardAsNotMedia(e);
    expect(await listPending()).toHaveLength(0);
    // Next occurrence of the same raw title never reaches search or confirmation.
    const backend: Backend = {
      id: 'anilist',
      supports: ['anime'],
      isConnected: () => Promise.resolve(true),
      connect: () => Promise.resolve(),
      disconnect: () => Promise.resolve(),
      search: async () => [],
      scrobble: () => Promise.resolve(),
    };
    const result = await resolveEvent(event('w', 'Some Junk'), { candidates: [backend] });
    expect(result.resolved).toBeUndefined();
    expect(result.needsConfirmation).toBe(false);
    expect(result.notMedia).toBe(true);
  });
});

describe('saveCorrection / getCorrection (CS-077)', () => {
  it('stores and retrieves position correction normalized by rawTitle', async () => {
    await saveCorrection('My Anime  ', { season: 2, episode: 10 });
    expect(await getCorrection('my anime')).toEqual({ season: 2, episode: 10 });
    expect(await getCorrection('other')).toBeUndefined();
  });
});

describe('stale confirmation actions', () => {
  const choice: ResolvedMedia = {
    kind: 'anime',
    title: 'Fixture',
    ids: { anilist: 5 },
    confidence: 1,
    source: 'search',
  };

  it.each(['sent', 'queued', 'failed'] as const)(
    'ignores stale confirmation of %s',
    async (status) => {
      const entry = { ...event('stale'), status };
      store.set('history', [entry]);
      await confirmChoice(event('stale'), choice);
      expect(store.get('history')).toEqual([entry]);
      expect(store.has('queue')).toBe(false);
      expect(store.has('alias:stale')).toBe(false);
    },
  );

  it('ignores a deleted event and deduplicates a simultaneous confirmation', async () => {
    const entry = event('double');
    await confirmChoice(entry, choice);
    expect(store.has('queue')).toBe(false);
    store.set('history', [entry]);
    await Promise.all([confirmChoice(entry, choice), confirmChoice(entry, choice)]);
    expect(store.get('queue')).toHaveLength(1);
    expect(store.get('history')).toEqual([
      expect.objectContaining({
        status: 'queued',
        resolved: expect.objectContaining({ title: 'Fixture' }),
      }),
    ]);
  });
});
