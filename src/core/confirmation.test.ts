import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { store, onConnection } = vi.hoisted(() => ({
  store: new Map<string, unknown>(),
  onConnection: { hook: undefined as (() => Promise<void>) | undefined },
}));

vi.mock('wxt/browser', async () => {
  const storage = (await import('../test/fake-storage')).fakeStorage(store);
  const get = storage.local.get.bind(storage.local);
  storage.local.get = async (keys) => {
    if (keys === 'backends:anilist' && onConnection.hook) {
      const hook = onConnection.hook;
      onConnection.hook = undefined;
      await hook();
    }
    return get(keys);
  };
  return { browser: { storage } };
});

import {
  confirmChoice,
  discardAsNotMedia,
  getCorrection,
  listPending,
  saveCorrection,
} from './confirmation';
import { resolveEvent } from './resolver/index';
import { decisionKey, readCache, writeCache } from './resolver/cache';
import { deleteHistoryEntry } from './history';
import { archivedReceiptRecord } from './ledger/backfill-records';
import { applicationLedger, applicationLedgerDatabase } from './ledger/runtime';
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

beforeEach(() => {
  store.clear();
  onConnection.hook = undefined;
});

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

  it('can approve just this occurrence without saving a future alias', async () => {
    const e = event('once');
    store.set('history', [e]);
    await confirmChoice(
      e,
      {
        kind: 'anime',
        title: 'One-time match',
        ids: { anilist: 21 },
        confidence: 1,
        source: 'search',
      },
      false,
    );
    expect(store.get(decisionKey('alias', e.state))).toBeUndefined();
    expect((store.get('queue') as ScrobbleEvent[])[0]?.id).toBe(e.id);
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

describe('durable Not media decisions', () => {
  it('checks again in the write transaction after the optimistic read resolved', async () => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    vi.stubGlobal('IDBKeyRange', IDBKeyRange);
    try {
      const shown = event('stale-after-read');
      store.set('history', [shown]);
      const ledger = await applicationLedger();
      const read = ledger.reviewHistoryEdit.bind(ledger);
      const newer = { ...shown, reviewTitle: 'Change after optimistic read' };
      vi.spyOn(ledger, 'reviewHistoryEdit').mockImplementationOnce(async (id) => {
        const reviewed = await read(id);
        await ledger.mutate(id, (prior) => ({ ...prior, event: newer }));
        return reviewed;
      });
      expect(await discardAsNotMedia(shown)).toBe(false);
      expect(await ledger.getEvent(shown.id)).toEqual(newer);
      expect(store.has(decisionKey('not-media', shown.state))).toBe(false);
      expect(await discardAsNotMedia(newer)).toBe(true);
      expect(await ledger.getEvent(shown.id)).toBeUndefined();
      expect(store.get(decisionKey('not-media', shown.state))).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each([
    'newer-review',
    'claimed-job',
    'current-receipt',
    'archived-receipt',
    'delivery-marker',
    'fresh',
  ] as const)('preserves newer work and every form of delivery evidence: %s', async (mode) => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    vi.stubGlobal('IDBKeyRange', IDBKeyRange);
    try {
      const shown = event('reviewed', 'Fixture title');
      shown.state.episode = 4;
      store.set('history', [shown]);
      const ledger = await applicationLedger();
      const receipt = {
        eventId: shown.id,
        backendId: 'anilist',
        accountId: 'fixture-account',
        outcome: 'uncertain' as const,
        outcomeAt: 2,
        attempts: 1,
      };
      if (mode === 'archived-receipt') {
        await (
          await applicationLedgerDatabase()
        ).transact(['meta'], 'readwrite', (tx, done) => {
          const request = tx.objectStore('meta').put(archivedReceiptRecord(receipt));
          request.onsuccess = () => done(true);
        });
      } else if (mode !== 'fresh') {
        await ledger.mutate(shown.id, (prior) => ({
          ...prior,
          event:
            mode === 'newer-review'
              ? {
                  ...shown,
                  reviewTitle: 'Changed elsewhere',
                  state: { ...shown.state, episode: 6 },
                }
              : mode === 'delivery-marker'
                ? { ...shown, delivered: { anilist: 'uncertain' } }
                : shown,
          jobs:
            mode === 'claimed-job'
              ? [
                  {
                    eventId: shown.id,
                    backendId: 'anilist',
                    accountId: 'fixture-account',
                    status: 'inflight',
                    nextAttemptAt: 2,
                    attempts: 1,
                    claimToken: 'already-claimed',
                  },
                ]
              : [],
          receipts: mode === 'current-receipt' ? [receipt] : [],
        }));
      }
      const before = await ledger.reviewHistoryEdit(shown.id);
      expect(await discardAsNotMedia(shown)).toBe(mode === 'fresh');
      expect(await ledger.reviewHistoryEdit(shown.id)).toEqual(mode === 'fresh' ? null : before);
      expect(store.get(decisionKey('not-media', shown.state))).toBe(
        mode === 'fresh' ? true : undefined,
      );
    } finally {
      vi.unstubAllGlobals();
    }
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

describe('DEF-028 confirmation and deleted occurrence boundaries', () => {
  it('does not resurrect a deleted event or write an alias from a stale confirmation', async () => {
    const e = event('deleted');
    const choice: ResolvedMedia = {
      kind: 'anime',
      title: 'Selected candidate',
      ids: { anilist: 42 },
      confidence: 1,
      source: 'search',
    };
    store.set('history', [e]);
    await deleteHistoryEntry(e.id);
    await confirmChoice(e, choice);
    expect(store.get('history')).toEqual([]);
    expect(store.get('queue') ?? []).toEqual([]);
    expect(store.get(decisionKey('alias', e.state))).toBeUndefined();
  });

  it('invalidates the stale cache and persists the exact chosen candidate', async () => {
    const e = event('choose');
    const stale: ResolvedMedia = {
      kind: 'anime',
      title: 'Stale candidate',
      ids: { anilist: 1 },
      confidence: 1,
      source: 'search',
    };
    const choice: ResolvedMedia = { ...stale, title: 'Chosen candidate', ids: { anilist: 2 } };
    store.set('history', [e]);
    await writeCache(e.state, stale);
    await confirmChoice(e, choice);
    expect(await readCache(e.state)).toBeUndefined();
    expect(store.get(decisionKey('alias', e.state))).toMatchObject({
      title: 'Chosen candidate',
      ids: { anilist: 2 },
      source: 'user',
    });
  });
});

describe('occurrence-only MangaDex title confirmation', () => {
  it('does not suppress the title or remember a global match even from a stale view', async () => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    vi.stubGlobal('IDBKeyRange', IDBKeyRange);
    try {
      const ordinary = event('one-release');
      ordinary.state = {
        ...ordinary.state,
        connectorId: 'mangadex',
        kind: 'manga',
        url: 'https://mangadex.org/chapter/12345678-1234-1234-1234-123456789abc',
        chapter: 12,
      };
      store.set('history', [{ ...ordinary, releaseReview: 'review-match' }]);
      const ledger = await applicationLedger();
      await discardAsNotMedia(ordinary);
      expect(store.get(decisionKey('not-media', ordinary.state))).toBeUndefined();
      expect(await ledger.getEvent(ordinary.id)).toMatchObject({ status: 'needs-confirmation' });

      await confirmChoice(
        ordinary,
        { kind: 'manga', title: 'One match', ids: { anilist: 1 }, confidence: 1, source: 'search' },
        true,
      );
      expect(await ledger.getEvent(ordinary.id)).toMatchObject({
        status: 'pending',
        releaseReview: 'review-match',
        resolved: { title: 'One match' },
      });
      expect(store.get(decisionKey('alias', ordinary.state))).toBeUndefined();
      expect(await ledger.dueJobs(Number.MAX_SAFE_INTEGER)).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('ordinary confirmation authorization cutover', () => {
  it.each(['local-only', 'changed-episode', 'fresh'] as const)(
    'handles %s during the connection read',
    async (mode) => {
      vi.stubGlobal('indexedDB', new IDBFactory());
      vi.stubGlobal('IDBKeyRange', IDBKeyRange);
      try {
        const pending = event('ordinary-confirmation');
        pending.state.url = 'https://fixture-confirmation.invalid/watch';
        pending.state.episode = 1;
        store.set('backends:anilist', { accessToken: 'fixture', accountId: 'original-account' });
        const ledger = await applicationLedger();
        expect(await ledger.mutate(pending.id, (prior) => ({ ...prior, event: pending }))).toBe(
          true,
        );
        onConnection.hook = async () => {
          if (mode === 'local-only')
            store.set('site-policy:v1', [
              { origin: 'https://fixture-confirmation.invalid', destinations: [] },
            ]);
          if (mode === 'changed-episode')
            await ledger.mutate(pending.id, (prior) => ({
              ...prior,
              event: { ...prior.event!, state: { ...prior.event!.state, episode: 2 } },
            }));
        };
        const accept = confirmChoice(pending, {
          title: 'Reviewed title',
          kind: 'anime',
          ids: new Proxy({ anilist: 42 }, {}),
          synonyms: new Proxy(['Reviewed title'], {}),
          confidence: 1,
          source: 'search',
        });
        if (mode === 'changed-episode') {
          await expect(accept).rejects.toThrow('confirmation changed');
          expect(await ledger.getEvent(pending.id)).toMatchObject({
            status: 'needs-confirmation',
            state: { episode: 2 },
          });
          expect(store.get(decisionKey('alias', pending.state))).toBeUndefined();
        } else {
          await accept;
          expect(await ledger.getEvent(pending.id)).toMatchObject({
            status: mode === 'local-only' ? 'pending' : 'queued',
            destinationIds: mode === 'local-only' ? [] : ['anilist'],
            state: pending.state,
            resolved: { ids: { anilist: 42 }, source: 'user' },
          });
          expect(store.get(decisionKey('alias', pending.state))).toMatchObject({
            ids: { anilist: 42 },
          });
        }
        const due = await ledger.dueJobs(Number.MAX_SAFE_INTEGER);
        if (mode === 'fresh')
          expect(due).toMatchObject([{ eventId: pending.id, accountId: 'original-account' }]);
        else expect(due).toEqual([]);
      } finally {
        vi.unstubAllGlobals();
      }
    },
  );
});
