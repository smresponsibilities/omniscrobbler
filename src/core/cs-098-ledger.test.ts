import 'fake-indexeddb/auto';
import { IDBFactory, forceCloseDatabase } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Backend, ScrobbleEvent } from '../types';

const { legacy, fault } = vi.hoisted(() => ({
  legacy: new Map<string, unknown>(),
  fault: { history: false },
}));

vi.mock('wxt/browser', async () => ({
  browser: {
    storage: (await import('../test/fake-storage')).fakeStorage(legacy, {
      beforeSet: (entries) => {
        if (fault.history && Object.hasOwn(entries, 'history'))
          throw new DOMException('Fixture write failure', 'QuotaExceededError');
      },
    }),
  },
}));

import { browser } from 'wxt/browser';
import { exportStore, importStore } from './backup';
import { deleteHistoryEntry, requestStartReview } from './history';
import { cancelEvent, drain, enqueue, queuedEvents } from './queue';
import { trackHeartbeat } from './tracker';
import { mapPendingUnit } from './confirmation';
import { confirmationSnapshot } from './confirmation-snapshot';
import { startTitleReviewSnapshot, startTitleReviewToken } from './start-title-review';
import { resumePendingCaptures } from './messages';
import { get, onLocalChange } from './storage';

const NAME = 'omniscrobbler-ledger';
const STORES = ['events', 'queue', 'receipts', 'sessions', 'meta'];
const NOW = 1_800_000_000_000;

function event(id: string, overrides: Partial<ScrobbleEvent> = {}): ScrobbleEvent {
  return {
    id,
    createdAt: NOW,
    state: {
      connectorId: 'generic-video',
      kind: 'movie',
      url: 'https://example.com/watch?private=fixture#secret',
      rawTitle: id,
      duration: 1200,
      progress: 1,
      paused: false,
      capturedAt: NOW,
    },
    status: 'pending',
    attempts: 0,
    delivered: {},
    ...overrides,
  };
}

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function complete(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new DOMException('Aborted', 'AbortError'));
  });
}

async function rows(store: string, name = NAME): Promise<unknown[]> {
  if (!(await indexedDB.databases()).some((db) => db.name === name)) return [];
  const db = await request(indexedDB.open(name));
  try {
    if (!db.objectStoreNames.contains(store)) return [];
    return await request(db.transaction(store).objectStore(store).getAll());
  } finally {
    db.close();
  }
}

function abortWrites() {
  let fired = false;
  function abort(req: IDBRequest, store: IDBObjectStore) {
    if (!STORES.includes(store.name) || fired) return;
    fired = true;
    req.addEventListener('success', () => store.transaction.abort(), { once: true });
  }
  const put = IDBObjectStore.prototype.put;
  const add = IDBObjectStore.prototype.add;
  const remove = IDBObjectStore.prototype.delete;
  vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: IDBObjectStore,
    value: unknown,
    key?: IDBValidKey,
  ) {
    const req = put.call(this, value, key);
    abort(req, this);
    return req;
  });
  vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (
    this: IDBObjectStore,
    value: unknown,
    key?: IDBValidKey,
  ) {
    const req = add.call(this, value, key);
    abort(req, this);
    return req;
  });
  vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementation(function (
    this: IDBObjectStore,
    key: IDBValidKey | IDBKeyRange,
  ) {
    const req = remove.call(this, key);
    abort(req, this);
    return req;
  });
}

async function snapshot() {
  return {
    history: (await get('history')) ?? [],
    queue: await queuedEvents(),
    receipts: await rows('receipts'),
  };
}

beforeEach(() => {
  legacy.clear();
  fault.history = false;
  vi.stubGlobal('indexedDB', new IDBFactory());
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('CS-098 ledger behavioral contract', () => {
  it('primitive guard: fake IDB abort rolls back both stores', async () => {
    const open = indexedDB.open('primitive-control', 1);
    open.onupgradeneeded = () => {
      open.result.createObjectStore('events', { keyPath: 'id' });
      open.result.createObjectStore('queue', { keyPath: 'id' });
    };
    const db = await request(open);
    try {
      const tx = db.transaction(['events', 'queue'], 'readwrite');
      const done = complete(tx);
      tx.objectStore('events').put({ id: 'one' });
      tx.objectStore('queue').put({ id: 'one' });
      tx.abort();
      await expect(done).rejects.toMatchObject({ name: 'AbortError' });
      expect(await rows('events', 'primitive-control')).toEqual([]);
      expect(await rows('queue', 'primitive-control')).toEqual([]);
    } finally {
      db.close();
    }
  });

  it('atomic enqueue rolls back queue, occurrence projection and receipts on write fault', async () => {
    const row = event('enqueue-abort');
    legacy.set('history', [row]);
    const before = await snapshot();
    fault.history = true;
    abortWrites();
    const operation = enqueue({ ...row, status: 'queued', destinationIds: ['trakt'] }, 0, true);
    await expect(operation).rejects.toBeDefined();
    fault.history = false;
    vi.restoreAllMocks();
    expect(await snapshot()).toEqual(before);
  });

  it('atomic delete rolls back all affected stores on write fault', async () => {
    const row = event('delete-abort', { status: 'queued', destinationIds: ['trakt'] });
    legacy.set('history', [row]);
    legacy.set('queue', [row]);
    const before = await snapshot();
    fault.history = true;
    abortWrites();
    await expect(deleteHistoryEntry(row.id)).rejects.toBeDefined();
    fault.history = false;
    vi.restoreAllMocks();
    expect(await snapshot()).toEqual(before);
  });

  it('atomic cancel leaves the original occurrence and job intact on abort', async () => {
    const row = event('cancel-abort', { status: 'queued', destinationIds: ['trakt'] });
    legacy.set('history', [row]);
    legacy.set('queue', [row]);
    const before = await snapshot();
    abortWrites();
    // The legacy path writes history before queue; failing that write is a positive guard.
    fault.history = true;
    await expect(cancelEvent(row.id)).rejects.toBeDefined();
    fault.history = false;
    vi.restoreAllMocks();
    expect(await snapshot()).toEqual(before);
  });

  it('interrupted migration retries without duplicating or replaying uncertain outcomes', async () => {
    const pending = event('pending', { resolutionPending: true });
    const inflight = event('inflight', {
      status: 'queued',
      delivered: { trakt: 'inflight' },
      destinationIds: ['trakt'],
    });
    const uncertain = event('uncertain', { status: 'failed', delivered: { trakt: 'uncertain' } });
    const sent = event('sent', { status: 'sent', delivered: { trakt: 'ok' } });
    legacy.set('history', [pending, inflight, uncertain, sent]);
    legacy.set('queue', [inflight]);
    abortWrites();
    const migrationAborted = await get('history').then(
      () => false,
      () => true,
    );
    expect(migrationAborted).toBe(true);
    vi.restoreAllMocks();
    expect(await rows('meta')).not.toContainEqual({ key: 'migrationVersion', value: 1 });
    const recovered = await get('history');
    expect(recovered?.map((row) => row.id).sort()).toEqual([
      'inflight',
      'pending',
      'sent',
      'uncertain',
    ]);
    expect(recovered?.find((row) => row.id === 'inflight')?.delivered.trakt).toBe('uncertain');
    expect(await rows('meta')).toContainEqual({ key: 'migrationVersion', value: 1 });
    expect(await get('history')).toEqual(recovered);
    expect(await rows('events')).toHaveLength(4);
  });

  it('authoritative migration ignores retained legacy snapshot after cutover', async () => {
    const row = event('legacy', { status: 'sent', delivered: { trakt: 'ok' } });
    legacy.set('history', [row]);
    await get('history');
    expect(await rows('events')).toEqual([expect.objectContaining({ id: row.id })]);
    legacy.set('history', [row, event('stale-writer')]);
    expect((await get('history'))?.map((value) => value.id)).toEqual([row.id]);
  });

  it('overlapping enqueues and cancel preserve all distinct occurrences in IDB', async () => {
    const a = event('a');
    const b = event('b');
    legacy.set('history', [a, b]);
    await get('history');
    await Promise.all([
      enqueue({ ...a, status: 'queued', destinationIds: ['trakt'] }, 0, true),
      enqueue({ ...b, status: 'queued', destinationIds: ['trakt'] }, 0, true),
    ]);
    await Promise.all([
      cancelEvent(a.id),
      drain([]),
      trackHeartbeat({ ...a.state, progress: 0.1 }, 21),
      trackHeartbeat({ ...b.state, progress: 0.2 }, 22),
    ]);
    expect((await queuedEvents()).map((row) => row.id)).toEqual([b.id]);
    expect(await rows('events')).toHaveLength(4);
    expect(await rows('sessions')).toHaveLength(2);
    expect(await rows('queue')).toEqual([
      expect.objectContaining({ eventId: b.id, backendId: 'trakt' }),
    ]);
  });

  it.each([
    ['movie', 'youtube', 'https://www.youtube.com/watch?v=fixture'],
    ['movie', 'netflix', 'https://www.netflix.com/watch/1'],
    ['show', 'netflix', 'https://www.netflix.com/watch/2'],
    ['anime', 'crunchyroll', 'https://www.crunchyroll.com/watch/ABC'],
    ['manga', 'mangadex', 'https://mangadex.org/chapter/12345678-1234-1234-1234-123456789abc'],
    ['manga', 'webtoons', 'https://www.webtoons.com/en/x/viewer?title_no=1&episode_no=1'],
    ['novel', 'royal-road', 'https://www.royalroad.com/fiction/1/x/chapter/1'],
  ] as const)(
    'records %s on %s at start and promotes the same occurrence only after consumption',
    async (kind, connectorId, url) => {
      const reading = kind === 'manga' || kind === 'novel';
      const state = {
        ...event('Start fixture').state,
        kind,
        connectorId,
        url,
        progress: 0,
        duration: reading ? undefined : 100,
        ...(reading ? { chapter: 1 } : {}),
      };
      const started = await trackHeartbeat(state, 33);
      expect(started?.startedOnly).toBe(true);
      expect(await queuedEvents()).toEqual([]);
      expect(
        await enqueue({ ...started!, status: 'queued', destinationIds: ['trakt'] }),
      ).toBeUndefined();
      let completed;
      const samples = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1];
      for (const [index, progress] of samples.entries()) {
        const captured = await trackHeartbeat(
          { ...state, capturedAt: NOW + (index + 1) * 10_000, progress },
          33,
        );
        if (captured) completed = captured;
      }
      expect(completed?.id).toBe(started?.id);
      expect(await rows('events')).toEqual([
        expect.objectContaining({ id: started?.id, startedOnly: false, resolutionPending: true }),
      ]);
      expect(await queuedEvents()).toEqual([]);
    },
  );

  it('keeps a newer review across stale forms, while playback observations do not revoke fresh review', async () => {
    const state = { ...event('Captured source').state, duration: 100, progress: 0 };
    const started = (await trackHeartbeat(state, 33))!;
    const original = await startTitleReviewToken(startTitleReviewSnapshot(started));
    const newer = await requestStartReview(started.id, 'Newer private review', original);
    expect(newer).toMatch(/^[a-f0-9]{64}$/);
    expect(await requestStartReview(started.id, 'Stale form', original)).toBeUndefined();
    await trackHeartbeat({ ...state, progress: 0.1, capturedAt: NOW + 10000 }, 33);
    const ledger = await (await import('./ledger/runtime')).applicationLedger();
    expect((await ledger.getEvent(started.id))?.reviewTitle).toBe('Newer private review');
    const next = await requestStartReview(started.id, 'Deliberate fresh edit', newer!);
    expect(next).toMatch(/^[a-f0-9]{64}$/);
    expect(next).not.toBe(newer);
    expect((await ledger.getEvent(started.id))?.reviewTitle).toBe('Deliberate fresh edit');
    expect(await queuedEvents()).toEqual([]);
  });

  it('preserves a user review title through checkpoints and completion without changing raw evidence', async () => {
    const state = { ...event('Captured title').state, duration: 100, progress: 0 };
    const started = await trackHeartbeat(state, 33);
    const openToken = await startTitleReviewToken(startTitleReviewSnapshot(started!));
    const savedToken = await requestStartReview(started!.id, 'Correct title', openToken);
    expect(savedToken).toMatch(/^[a-f0-9]{64}$/);
    for (let index = 1; index <= 9; index++) {
      await trackHeartbeat(
        { ...state, capturedAt: NOW + index * 10_000, progress: index / 10 },
        33,
      );
    }
    expect(await rows('events')).toEqual([
      expect.objectContaining({
        id: started?.id,
        reviewTitle: 'Correct title',
        startedOnly: false,
        resolutionPending: true,
        state: expect.objectContaining({ rawTitle: 'Captured title' }),
      }),
    ]);
    expect(await requestStartReview(started!.id, 'Too late', savedToken!)).toBeUndefined();
    const scrobble = vi.fn(async () => {});
    const search = vi.fn(async () => []);
    const backend: Backend = {
      id: 'trakt',
      supports: ['movie'],
      isConnected: async () => true,
      connect: async () => {},
      disconnect: async () => {},
      search,
      scrobble,
    };
    await resumePendingCaptures(async () => true, { candidates: [backend] });
    expect(await rows('events')).toEqual([
      expect.objectContaining({
        id: started?.id,
        reviewTitle: 'Correct title',
        status: 'needs-confirmation',
        resolutionPending: false,
      }),
    ]);
    expect(await queuedEvents()).toEqual([]);
    expect(search).not.toHaveBeenCalled();
    expect(scrobble).not.toHaveBeenCalled();
  });

  it('checkpoints the latest position without announcing or completing another capture', async () => {
    const state = {
      ...event('Resume fixture').state,
      duration: 100,
      progress: 0,
      position: 0,
    };
    const started = await trackHeartbeat(state, 33);
    expect(started?.startedOnly).toBe(true);
    expect(
      await trackHeartbeat({ ...state, capturedAt: NOW + 20_000, progress: 0.2, position: 20 }, 33),
    ).toBeNull();
    expect(
      await trackHeartbeat(
        { ...state, capturedAt: NOW + 21_000, progress: 0.1, position: 10, paused: true },
        33,
      ),
    ).toBeNull();
    expect(await rows('events')).toEqual([
      expect.objectContaining({
        id: started?.id,
        createdAt: NOW,
        startedOnly: true,
        state: expect.objectContaining({ progress: 0.1, position: 10, paused: true }),
      }),
    ]);
    expect(await queuedEvents()).toEqual([]);
  });

  it.each([8, 19, 45])(
    'records a known %s-second video locally without delivery',
    async (duration) => {
      const state = {
        ...event('Short video').state,
        connectorId: 'youtube',
        url: 'https://www.youtube.com/watch?v=short123',
        duration,
        progress: 0,
      };
      const started = await trackHeartbeat(state, 33);
      expect(started?.startedOnly).toBe(true);
      expect(
        await trackHeartbeat({ ...state, progress: 1, capturedAt: NOW + duration * 1000 }, 33),
      ).toBeNull();
      expect(await rows('events')).toEqual([
        expect.objectContaining({ id: started?.id, startedOnly: true }),
      ]);
      expect(await queuedEvents()).toEqual([]);
    },
  );

  it('records a recognized live stream once without completing it', async () => {
    const state = {
      ...event('Live broadcast').state,
      connectorId: 'youtube',
      url: 'https://www.youtube.com/live/live123',
      duration: undefined,
      live: true,
      progress: 0,
      position: 0,
    };
    const started = await trackHeartbeat(state, 33);
    expect(started?.startedOnly).toBe(true);
    expect(
      await trackHeartbeat({ ...state, position: 20, capturedAt: NOW + 20_000 }, 33),
    ).toBeNull();
    expect(await rows('events')).toEqual([
      expect.objectContaining({ id: started?.id, startedOnly: true }),
    ]);
    expect(await queuedEvents()).toEqual([]);
  });

  it('ignores a short interruption of an already recognized long YouTube video', async () => {
    const state = {
      ...event('Main video').state,
      connectorId: 'youtube',
      url: 'https://www.youtube.com/watch?v=main123',
      duration: 100,
      progress: 0,
    };
    const started = await trackHeartbeat(state, 33);
    expect(
      await trackHeartbeat({ ...state, duration: 8, rawTitle: 'Ad', capturedAt: NOW + 1000 }, 33),
    ).toBeNull();
    expect(await rows('events')).toEqual([expect.objectContaining({ id: started?.id, state })]);
  });

  it('does not create a start or replace the active ID when a short ad interrupts playback', async () => {
    const state = { ...event('Main feature').state, duration: 100, progress: 0 };
    const started = await trackHeartbeat(state, 33);
    expect(started?.startedOnly).toBe(true);
    expect(
      await trackHeartbeat(
        { ...state, rawTitle: 'Advertisement', duration: 8, capturedAt: NOW + 1000 },
        33,
      ),
    ).toBeNull();
    expect(await rows('events')).toEqual([
      expect.objectContaining({ id: started?.id, startedOnly: true, state }),
    ]);
    expect(await rows('sessions')).toEqual([
      expect.objectContaining({ occurrenceId: started?.id, rawTitle: state.rawTitle }),
    ]);
  });

  it('maps a pending split-season episode without changing the captured unit or dispatching', async () => {
    const row = event('mapped', { status: 'needs-confirmation' });
    row.state = { ...row.state, kind: 'anime', episode: 24 };
    await (
      await import('./ledger/runtime')
    )
      .applicationLedger()
      .then((ledger) => ledger.importHistory([row]));
    const ledger = await (await import('./ledger/runtime')).applicationLedger();
    await ledger.mutate(row.id, (prior) =>
      prior.event ? { ...prior, event: { ...prior.event, status: 'needs-confirmation' } } : null,
    );
    const shown = confirmationSnapshot((await ledger.getEvent(row.id))!);
    expect(await mapPendingUnit(row.id, shown, { episode: 12 })).toBe(true);
    expect(await mapPendingUnit(row.id, shown, { episode: 13 })).toBe(false);
    const refreshed = confirmationSnapshot((await ledger.getEvent(row.id))!);
    expect(await mapPendingUnit(row.id, refreshed, { episode: 13 })).toBe(true);
    const current = confirmationSnapshot((await ledger.getEvent(row.id))!);
    expect(await mapPendingUnit(row.id, current, { episode: 1.5 })).toBe(false);
    expect(await mapPendingUnit(row.id, current, { chapter: 4 })).toBe(false);
    expect(await ledger.getEvent(row.id)).toMatchObject({
      capturedUnit: { episode: 24 },
      state: { episode: 13 },
      status: 'needs-confirmation',
    });
    expect(await queuedEvents()).toEqual([]);
  });

  it('cancels an incomplete occurrence without sending or resurrecting it', async () => {
    const state = { ...event('Cancelled start').state, duration: 100, progress: 0 };
    const started = await trackHeartbeat(state, 33);
    expect(started?.startedOnly).toBe(true);
    expect(await cancelEvent(started!.id)).toBe(true);
    for (const [index, progress] of [0.1, 0.2, 0.5, 0.8, 1].entries()) {
      expect(
        await trackHeartbeat({ ...state, capturedAt: NOW + (index + 1) * 10_000, progress }, 33),
      ).toBeNull();
    }
    expect(await queuedEvents()).toEqual([]);
    expect(await rows('events')).toEqual([
      expect.objectContaining({
        id: started?.id,
        status: 'failed',
        lastError: 'Cancelled by user',
      }),
    ]);
  });

  it('revision hint refreshes logical history subscribers without a legacy history write', async () => {
    const notify = vi.fn();
    const unsubscribe = onLocalChange(notify, (key) => key === 'history');
    try {
      await browser.storage.local.set({ ledgerRev: 1 });
      expect(notify).toHaveBeenCalledTimes(1);
    } finally {
      unsubscribe();
    }
    await browser.storage.local.set({ ledgerRev: 2 });
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it.each([1, 2])(
    'legacy v%i backup round-trips into authoritative IDB without sendable jobs',
    async (version) => {
      const row = event('imported', {
        status: 'queued',
        delivered: { trakt: 'inflight' },
        destinationIds: ['trakt'],
        resolutionPending: true,
      });
      const backup = {
        version,
        exportedAt: NOW,
        store: {
          history: [row],
          queue: [row],
          sessions: { private: 'fixture' },
          'resolve:private': { token: 'fixture' },
          'backends:trakt': { token: 'fixture' },
        },
      };
      await importStore(backup);
      await importStore(backup);
      const exported = await exportStore();
      expect(Object.keys(exported.store)).toEqual(['history']);
      expect(exported.store.history).toEqual([
        expect.objectContaining({
          id: row.id,
          status: 'pending',
          delivered: { trakt: 'uncertain' },
          state: expect.objectContaining({ url: 'https://example.com/watch' }),
        }),
      ]);
      expect(await queuedEvents()).toEqual([]);
      expect(await rows('events')).toEqual([expect.objectContaining({ id: row.id })]);
      expect(await rows('receipts')).toEqual([
        expect.objectContaining({ eventId: row.id, backendId: 'trakt', outcome: 'uncertain' }),
      ]);
      expect(await rows('queue')).toEqual([]);
    },
  );
});

describe('CS-098 connection and import boundaries', () => {
  it('reopens the authoritative connection after an abnormal database close', async () => {
    const opened: IDBDatabase[] = [];
    const original = indexedDB.open.bind(indexedDB);
    vi.spyOn(indexedDB, 'open').mockImplementation((name, version) => {
      const req = original(name, version);
      req.addEventListener('success', () => {
        if (name === NAME) opened.push(req.result);
      });
      return req;
    });
    const row = event('reconnect');
    legacy.set('history', [row]);
    expect(await get('history')).toEqual([row]);
    expect(opened.length).toBeGreaterThan(0);
    // v6.2.5's declaration mistakenly types the argument as the constructor;
    // the implementation accepts an actual IDBDatabase instance.
    for (const db of opened.slice()) {
      forceCloseDatabase(db as unknown as Parameters<typeof forceCloseDatabase>[0]);
    }
    expect(await get('history')).toEqual([row]);
    expect(opened.length).toBeGreaterThan(1);
  });

  it('does not block a versionchange with a cached connection', async () => {
    legacy.set('history', [event('upgrade')]);
    await get('history');
    expect((await indexedDB.databases()).map((db) => db.name)).toContain(NAME);
    const upgrade = indexedDB.open(NAME, 2);
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      upgrade.onsuccess = () => resolve(upgrade.result);
      upgrade.onerror = () => reject(upgrade.error);
      upgrade.onblocked = () => reject(new Error('Ledger connection blocked versionchange'));
    });
    try {
      expect(db.version).toBe(2);
      expect(
        await request(db.transaction('events').objectStore('events').get('upgrade')),
      ).toMatchObject({ id: 'upgrade' });
    } finally {
      db.close();
    }
  });

  it('aborted backup import leaves the previous history, jobs and receipts unchanged', async () => {
    const prior = event('prior', { status: 'sent', delivered: { trakt: 'ok' } });
    legacy.set('history', [prior]);
    const before = await snapshot();
    fault.history = true;
    abortWrites();
    await expect(
      importStore({ version: 2, exportedAt: NOW, store: { history: [event('new')] } }),
    ).rejects.toBeDefined();
    fault.history = false;
    vi.restoreAllMocks();
    expect(await snapshot()).toEqual(before);
  });
});

describe('CS-098 post-commit privacy cleanup', () => {
  it('retains the original snapshot on abort, then scrubs every migrated key after commit', async () => {
    const row = event('private-legacy', { status: 'sent', delivered: { trakt: 'ok' } });
    legacy.set('history', [row]);
    legacy.set('queue', []);
    legacy.set('receipts', []);
    legacy.set('sessions', {});
    legacy.set('settings', { undoWindowSeconds: 5 });
    const remove = vi.spyOn(browser.storage.local, 'remove');
    abortWrites();
    await expect(get('history')).rejects.toBeDefined();
    expect(remove).not.toHaveBeenCalled();
    expect(legacy.get('history')).toEqual([row]);
    vi.restoreAllMocks();
    expect(await get('history')).toEqual([expect.objectContaining({ id: row.id })]);
    for (const key of ['history', 'queue', 'receipts', 'sessions', 'session']) {
      expect(legacy.has(key)).toBe(false);
    }
    expect(legacy.get('settings')).toEqual({ undoWindowSeconds: 5 });
    await deleteHistoryEntry(row.id);
    expect(await get('history')).toEqual([]);
    expect(legacy.has('history')).toBe(false);
    expect(legacy.has('queue')).toBe(false);
  });

  it('blocks access after cleanup failure and retries without reimporting the committed snapshot', async () => {
    const row = event('committed-once');
    legacy.set('history', [row]);
    const remove = browser.storage.local.remove.bind(browser.storage.local);
    const scrub = vi.spyOn(browser.storage.local, 'remove').mockImplementationOnce(async () => {
      throw new Error('Injected cleanup failure');
    });
    await expect(get('history')).rejects.toThrow('Injected cleanup failure');
    expect(await rows('meta')).toContainEqual({ key: 'migrationVersion', value: 1 });
    expect(legacy.has('history')).toBe(true);
    legacy.set('history', [row, event('must-not-reimport')]);
    scrub.mockImplementation(remove);
    expect(await get('history')).toEqual([row]);
    expect(legacy.has('history')).toBe(false);
    expect(await rows('events')).toHaveLength(1);
  });
});

describe('CS-097b explicit sync lock contention', () => {
  it('waits behind an active automatic drain and sends a delayed occurrence exactly once', async () => {
    const first = event('automatic', {
      status: 'queued',
      destinationIds: ['trakt'],
      nextAttemptAt: NOW,
    });
    const second = event('forced', {
      status: 'queued',
      destinationIds: ['trakt'],
      undoUntil: NOW + 40_000,
      nextAttemptAt: NOW + 40_000,
    });
    legacy.set('history', [first, second]);
    legacy.set('queue', [first, second]);
    await get('history');

    // Deterministic Web Lock contract: exclusive ownership, FIFO waiters, and
    // ifAvailable returns null rather than enqueuing. Other lock names are independent.
    let owner = false;
    const waiters: Array<() => void> = [];
    const lockRequests: boolean[] = [];
    type Callback = (lock: { name: string } | null) => unknown;
    const locks = {
      request: async (
        name: string,
        options: { ifAvailable?: boolean } | Callback,
        callback?: Callback,
      ) => {
        const run = typeof options === 'function' ? options : callback!;
        if (name !== 'omni:queue:drain') return run({ name });
        const nonblocking = typeof options !== 'function' && options.ifAvailable === true;
        lockRequests.push(nonblocking);
        if (owner && nonblocking) return run(null);
        if (owner) await new Promise<void>((resolve) => waiters.push(resolve));
        owner = true;
        try {
          return await run({ name });
        } finally {
          const next = waiters.shift();
          if (next) next();
          else owner = false;
        }
      },
    };
    vi.stubGlobal('navigator', { locks });
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const send = vi.fn(async (row: ScrobbleEvent) => {
      if (row.id === first.id) await held;
    });
    const backend: Backend = {
      id: 'trakt',
      supports: ['movie'],
      isConnected: async () => true,
      connect: async () => {},
      disconnect: async () => {},
      search: async () => [],
      scrobble: send,
    };
    const automatic = drain([backend], NOW);
    let forced: Promise<void> | undefined;
    try {
      await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
      expect(await rows('queue')).toContainEqual(
        expect.objectContaining({ eventId: first.id, status: 'inflight' }),
      );
      forced = drain([backend], NOW + 1, { force: true });
      await vi.waitFor(() => expect(lockRequests).toEqual([true, false]));
      expect(waiters).toHaveLength(1);
      expect(send).toHaveBeenCalledTimes(1);
      await drain([backend], NOW + 1);
      expect(lockRequests).toEqual([true, false, true]);
      expect(waiters).toHaveLength(1);
    } finally {
      release();
      await Promise.all([automatic, forced]);
    }
    expect(send.mock.calls.map(([row]) => row.id)).toEqual([first.id, second.id]);
    expect(await rows('queue')).toEqual([]);
    expect(await rows('receipts')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ eventId: first.id, outcome: 'ok' }),
        expect.objectContaining({ eventId: second.id, outcome: 'ok' }),
      ]),
    );
  });
});
