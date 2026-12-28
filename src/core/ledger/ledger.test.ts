import 'fake-indexeddb/auto';
import { IDBFactory, forceCloseDatabase } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScrobbleEvent } from '../../types';
import { confirmationSnapshot } from '../confirmation-snapshot';
import { buildManualHistoryRecord, manualHistoryInput } from '../manual-history-record';
import { triageAuditKey } from '../triage/records';
import { archivedReceiptRecord } from './backfill-records';
import { LedgerDatabase, readRequest } from './database';
import { Ledger, type LegacyLedgerSnapshot } from './ledger';

function row(id: string, extra: Partial<ScrobbleEvent> = {}): ScrobbleEvent {
  return {
    id,
    createdAt: 100,
    state: {
      connectorId: 'fixture',
      kind: 'movie',
      rawTitle: id,
      url: 'https://example.com/watch',
      progress: 1,
      paused: false,
      capturedAt: 100,
    },
    status: 'pending',
    attempts: 0,
    delivered: {},
    ...extra,
  };
}

let factory: IDBFactory;
let db: LedgerDatabase;
let ledger: Ledger;
let publish: ReturnType<typeof vi.fn<(revision: number) => void>>;

beforeEach(() => {
  factory = new IDBFactory();
  db = new LedgerDatabase(factory);
  publish = vi.fn<(revision: number) => void>();
  ledger = new Ledger(db, publish);
});

afterEach(() => {
  vi.restoreAllMocks();
  db.close();
});

describe('reviewed single History deletion', () => {
  it('keeps an active claim, and then requires a fresh displayed row after settlement', async () => {
    const source = row('source', { destinationIds: ['trakt'] });
    const peer = row('peer', { destinationIds: ['simkl'] });
    await ledger.migrate(async () => ({ history: [source, peer] }));
    expect(await ledger.enqueue(source, 100)).toBe(true);
    expect(await ledger.enqueue(peer, 100)).toBe(true);
    const reviewed = (await ledger.getEvent(source.id))!;
    expect(await ledger.claim(source.id, 'trakt', 'live-claim', 110)).toBe(true);
    const inFlight = (await ledger.getEvent(source.id))!;
    expect(await ledger.deleteReviewed(reviewed)).toBe('in-flight');
    expect(await ledger.deleteReviewed(inFlight)).toBe('in-flight');
    expect(
      await ledger.settle(source.id, 'trakt', 'live-claim', {
        outcome: 'uncertain',
        outcomeAt: 120,
      }),
    ).toBe(true);
    expect(await ledger.deleteReviewed(reviewed)).toBe('changed');
    expect(await ledger.deleteReviewed(inFlight)).toBe('changed');
    expect(await ledger.getEvent(source.id)).toMatchObject({ delivered: { trakt: 'uncertain' } });
    expect(await ledger.deleteReviewed((await ledger.getEvent(source.id))!)).toBe('deleted');
    expect(await ledger.getEvent(source.id)).toBeUndefined();
    expect(await ledger.dueJobs(120)).toMatchObject([{ eventId: peer.id, backendId: 'simkl' }]);
    expect(await ledger.deleteReviewed(reviewed)).toBe('changed');
  });

  it('still deletes a reviewed unsent entry and leaves a different entry’s live claim intact', async () => {
    const source = row('source', { destinationIds: ['trakt'] });
    const peer = row('peer', { destinationIds: ['trakt'] });
    await ledger.migrate(async () => ({ history: [source, peer] }));
    expect(await ledger.enqueue(source, 100)).toBe(true);
    expect(await ledger.enqueue(peer, 100)).toBe(true);
    expect(await ledger.claim(peer.id, 'trakt', 'other-claim', 110)).toBe(true);
    expect(await ledger.deleteReviewed((await ledger.getEvent(source.id))!)).toBe('deleted');
    expect(await ledger.dueJobs(120)).toEqual([]);
    expect(
      await ledger.settle(peer.id, 'trakt', 'other-claim', { outcome: 'ok', outcomeAt: 120 }),
    ).toBe(true);
    expect(await ledger.getEvent(peer.id)).toMatchObject({ delivered: { trakt: 'ok' } });
  });
});

describe('canonical manga release completion', () => {
  it('atomically retains alternate release evidence without creating a second resolution request', async () => {
    await ledger.migrate(async () => ({}));
    const manga = (id: string, release: string, volume?: number): ScrobbleEvent => {
      const base = row(id, { resolutionPending: true });
      return {
        ...base,
        state: {
          ...base.state,
          connectorId: 'mangadex',
          kind: 'manga',
          url: 'https://mangadex.org/chapter/' + release,
          mangaSeriesId: '7f9915f2-3c98-4eb6-ac6f-f0bb489c8cb7',
          chapter: 12.5,
          volume,
        },
      };
    };
    const first = manga('first', '12345678-1234-1234-1234-123456789abc', 4);
    const second = manga('second', '22345678-1234-1234-1234-123456789abc', 4);
    const otherVolume = manga('other', '32345678-1234-1234-1234-123456789abc', 5);
    const unknown = manga('unknown', '42345678-1234-1234-1234-123456789abc');
    const complete = (event: ScrobbleEvent) =>
      ledger.changeSessions((sessions) => ({ sessions, event }));
    expect(await complete(first)).toBe(true);
    db.close();
    expect(await complete(second)).toBe(true);
    expect(await ledger.getEvent(first.id)).toEqual(first);
    expect(await ledger.getEvent(second.id)).toMatchObject({
      alternateRelease: true,
      resolutionPending: false,
      state: second.state,
    });
    expect(await complete(otherVolume)).toBe(true);
    expect(await complete(unknown)).toBe(true);
    expect((await ledger.getEvent(otherVolume.id))?.resolutionPending).toBe(true);
    expect(await ledger.getEvent(unknown.id)).toMatchObject({
      status: 'needs-confirmation',
      resolutionPending: false,
      state: unknown.state,
    });
    expect(await ledger.dueJobs(Number.MAX_SAFE_INTEGER)).toEqual([]);
    await ledger.clear();
    expect(await complete(second)).toBe(true);
    expect((await ledger.getEvent(second.id))?.resolutionPending).toBe(true);
    const afterClear = manga('unknown-first', '52345678-1234-1234-1234-123456789abc');
    await ledger.clear();
    expect(await complete(afterClear)).toBe(true);
    expect(await complete(first)).toBe(true);
    expect(await ledger.getEvent(first.id)).toMatchObject({
      status: 'needs-confirmation',
      resolutionPending: false,
    });
    expect(await ledger.dueJobs(Number.MAX_SAFE_INTEGER)).toEqual([]);
  });
});

describe('occurrence-only missing-volume review', () => {
  const release = (id: string, volume?: number) => {
    const base = row(id, { resolutionPending: true });
    base.state = {
      ...base.state,
      kind: 'manga',
      connectorId: 'mangadex',
      chapter: 3,
      volume,
      url:
        'https://mangadex.org/chapter/' +
        (id === 'original' ? 'a' : 'b') +
        '2222222-1234-1234-1234-123456789abc',
      mangaSeriesId: '7f9915f2-3c98-4eb6-ac6f-f0bb489c8cb7',
    };
    return base;
  };
  async function prepare() {
    const original = release('original', 1),
      unknown = release('other');
    await ledger.migrate(async () => ({}));
    for (const event of [original, unknown])
      await ledger.changeSessions((sessions) => ({ sessions, event }));
    expect(await ledger.getEvent(unknown.id)).toMatchObject({
      releaseReview: 'unreviewed',
      status: 'needs-confirmation',
    });
    return { original, unknown };
  }
  async function reviewRelease(id: string, decision: 'keep-local' | 'review-match') {
    const row = await ledger.getEvent(id);
    return ledger.reviewMangaRelease(id, row ? confirmationSnapshot(row) : 'absent', decision);
  }
  it('keeps one release across reload and rejects stale approval and enqueue', async () => {
    const { original, unknown } = await prepare();
    const stale = { ...unknown, destinationIds: ['anilist'] };
    expect(await ledger.enqueue(stale, 101, { requireConfirmation: true })).toBe(false);
    expect(await reviewRelease(unknown.id, 'keep-local')).toBe(true);
    db.close();
    expect(await ledger.getEvent(unknown.id)).toMatchObject({
      state: unknown.state,
      releaseReview: 'kept-local',
      status: 'pending',
      resolutionPending: false,
    });
    expect(await reviewRelease(unknown.id, 'review-match')).toBe(false);
    expect(await ledger.enqueue(stale, 102)).toBe(false);
    expect(await ledger.getEvent(original.id)).toEqual(original);
    expect(await ledger.historyCount()).toBe(2);
    expect(await ledger.dueJobs(999)).toEqual([]);
  });
  it('separate-review choice leaves title confirmation pending without authorizing a send', async () => {
    const { unknown } = await prepare();
    expect(await reviewRelease(unknown.id, 'review-match')).toBe(true);
    expect(await ledger.getEvent(unknown.id)).toMatchObject({
      status: 'needs-confirmation',
      resolutionPending: false,
    });
    expect((await ledger.getEvent(unknown.id))?.releaseReview).toBe('review-match');
    expect(await reviewRelease(unknown.id, 'review-match')).toBe(false);
    expect(await reviewRelease(unknown.id, 'keep-local')).toBe(true);
    expect((await ledger.getEvent(unknown.id))?.releaseReview).toBe('kept-local');
    expect(await ledger.dueJobs(999)).toEqual([]);
  });
  it.each(['keep-local', 'review-match'] as const)(
    'does not treat the independently reviewed release as canonical after %s and restart',
    async (decision) => {
      const { original, unknown } = await prepare();
      expect(await reviewRelease(unknown.id, decision)).toBe(true);
      db.close();
      expect(await ledger.backfillMangaMarkers()).toBe(0);
      const knownNext = release('known-next', 2);
      knownNext.state.url = knownNext.state.url.replace('/b', '/c');
      expect(await ledger.changeSessions((sessions) => ({ sessions, event: knownNext }))).toBe(
        true,
      );
      expect(await ledger.getEvent(knownNext.id)).toEqual(knownNext);
      const alternate = release('canonical-alternate', 1);
      alternate.state.url = alternate.state.url.replace('/b', '/d');
      expect(await ledger.changeSessions((sessions) => ({ sessions, event: alternate }))).toBe(
        true,
      );
      expect(await ledger.getEvent(alternate.id)).toMatchObject({
        alternateRelease: true,
        resolutionPending: false,
      });
      expect(await ledger.enqueue({ ...alternate, destinationIds: ['anilist'] }, 112)).toBe(false);
      expect(await ledger.getEvent(original.id)).toEqual(original);
      expect(await ledger.dueJobs(999)).toEqual([]);
    },
  );

  it('requires the displayed release decision even if the latest row still awaits review', async () => {
    const { unknown } = await prepare();
    const original = (await ledger.getEvent(unknown.id))!;
    await ledger.mutate(original.id, (prior) => ({
      ...prior,
      event: { ...prior.event!, reviewTitle: 'Newer decision context' },
    }));
    expect(
      await ledger.reviewMangaRelease(original.id, confirmationSnapshot(original), 'keep-local'),
    ).toBe(false);
    expect(await ledger.getEvent(original.id)).toMatchObject({
      releaseReview: 'unreviewed',
      reviewTitle: 'Newer decision context',
    });
    expect(await reviewRelease(original.id, 'keep-local')).toBe(true);
  });

  it('refuses a non-manga, ordinary review, stale or already handled record', async () => {
    const { original, unknown } = await prepare();
    expect(await reviewRelease(original.id, 'keep-local')).toBe(false);
    expect(await reviewRelease('absent', 'review-match')).toBe(false);
    await ledger.mutate(unknown.id, (prior) => ({
      ...prior,
      event: { ...prior.event!, delivered: { anilist: 'uncertain' } },
    }));
    expect(await reviewRelease(unknown.id, 'keep-local')).toBe(false);
    expect((await ledger.getEvent(unknown.id))?.releaseReview).toBe('unreviewed');
  });
});

describe('historical canonical manga marker backfill', () => {
  const manga = (
    id: string,
    release: string,
    volume: number | undefined,
    createdAt: number,
    extra: Partial<ScrobbleEvent> = {},
  ): ScrobbleEvent => {
    const base = row(id, { createdAt, resolutionPending: true, ...extra });
    return {
      ...base,
      state: {
        ...base.state,
        connectorId: 'mangadex',
        kind: 'manga',
        url: 'https://mangadex.org/chapter/' + release,
        mangaSeriesId: '7f9915f2-3c98-4eb6-ac6f-f0bb489c8cb7',
        chapter: 12.5,
        volume,
      },
    };
  };
  const original = manga('original', '12345678-1234-1234-1234-123456789abc', 4, 100, {
    status: 'sent',
    delivered: { trakt: 'ok' },
  });

  it('indexes existing completed history once and marks a later alternate release local-only', async () => {
    const unknown = manga('unknown', '22345678-1234-1234-1234-123456789abc', undefined, 120);
    const started = manga('started', '32345678-1234-1234-1234-123456789abc', 4, 130, {
      startedOnly: true,
    });
    const reread = manga('reread', '42345678-1234-1234-1234-123456789abc', 4, 140, {
      localReread: true,
    });
    const cancelled = manga('cancelled', '52345678-1234-1234-1234-123456789abc', 4, 150, {
      status: 'failed',
      lastError: 'Cancelled by user',
    });
    const alternate = manga('alternate', '62345678-1234-1234-1234-123456789abc', 4, 160, {
      alternateRelease: true,
    });
    await ledger.migrate(async () => ({
      history: [original, unknown, started, reread, cancelled, alternate, row('movie')],
    }));
    expect(await ledger.backfillMangaMarkers()).toBe(3);
    expect(await ledger.backfillMangaMarkers()).toBe(0);
    expect(await ledger.getEvent(original.id)).toMatchObject({
      id: original.id,
      status: 'sent',
      delivered: { trakt: 'ok' },
      state: original.state,
    });
    expect(await ledger.historyCount()).toBe(7);
    const next = manga('next', '72345678-1234-1234-1234-123456789abc', 4, 200);
    expect(await ledger.changeSessions((sessions) => ({ sessions, event: next }))).toBe(true);
    expect(await ledger.getEvent(next.id)).toMatchObject({
      alternateRelease: true,
      resolutionPending: false,
      state: next.state,
    });
    expect(await ledger.dueJobs(Number.MAX_SAFE_INTEGER)).toEqual([]);
  });

  it('requests confirmation for a missing-volume history match after backfill', async () => {
    const unknown = manga('unknown', '22345678-1234-1234-1234-123456789abc', undefined, 100);
    await ledger.migrate(async () => ({ history: [unknown] }));
    expect(await ledger.backfillMangaMarkers()).toBe(1);
    const known = manga('known', '32345678-1234-1234-1234-123456789abc', 4, 200);
    expect(await ledger.changeSessions((sessions) => ({ sessions, event: known }))).toBe(true);
    expect(await ledger.getEvent(known.id)).toMatchObject({
      status: 'needs-confirmation',
      resolutionPending: false,
      state: known.state,
    });
    expect(await ledger.dueJobs(Number.MAX_SAFE_INTEGER)).toEqual([]);
  });

  it('indexes newly imported portable MangaDex history before a later completion', async () => {
    await ledger.migrate(async () => ({}));
    expect(await ledger.importHistory([original])).toBe(1);
    expect(await ledger.backfillMangaMarkers()).toBe(0);
    const next = manga('next', '72345678-1234-1234-1234-123456789abc', 4, 200);
    expect(await ledger.changeSessions((sessions) => ({ sessions, event: next }))).toBe(true);
    expect(await ledger.getEvent(next.id)).toMatchObject({
      alternateRelease: true,
      resolutionPending: false,
      state: next.state,
    });
  });

  it('keeps an existing marker when backfill runs again', async () => {
    const live = manga('live', '32345678-1234-1234-1234-123456789abc', 4, 50);
    await ledger.migrate(async () => ({ history: [original] }));
    expect(await ledger.changeSessions((sessions) => ({ sessions, event: live }))).toBe(true);
    expect(await ledger.backfillMangaMarkers()).toBe(0);
    const next = manga('next', '72345678-1234-1234-1234-123456789abc', 4, 200);
    expect(await ledger.changeSessions((sessions) => ({ sessions, event: next }))).toBe(true);
    expect(await ledger.getEvent(next.id)).toMatchObject({
      alternateRelease: true,
      resolutionPending: false,
    });
  });
});

describe('CS-098 foundation', () => {
  it('keeps frozen destination numbering in durable history without rewriting raw evidence', async () => {
    const base = row('mapped');
    const event = {
      ...base,
      state: { ...base.state, kind: 'show' as const, episode: 42 },
      destinationIds: ['trakt'],
      destinationUnits: { trakt: { episode: 3, season: 2, providerId: '123' } },
    };
    await ledger.migrate(async () => ({ history: [event] }));
    expect(await ledger.enqueue(event, 100)).toBe(true);
    const stored = await ledger.getEvent(event.id);
    expect(stored?.destinationUnits).toEqual(event.destinationUnits);
    expect(stored?.state.episode).toBe(42);
  });
  it('creates the full v1 schema and bounded compound indexes', async () => {
    const native = await db.open();
    expect([...native.objectStoreNames].sort()).toEqual(
      ['events', 'queue', 'receipts', 'sessions', 'works', 'units', 'revisions', 'meta'].sort(),
    );
    const tx = native.transaction(['events', 'queue', 'receipts']);
    expect(tx.objectStore('events').index('byCreatedAt').keyPath).toEqual(['createdAt', 'id']);
    expect(tx.objectStore('queue').index('byBackendDue').keyPath).toEqual([
      'backendId',
      'status',
      'nextAttemptAt',
      'eventId',
    ]);
    expect(tx.objectStore('receipts').index('byEventId').keyPath).toBe('eventId');
  });

  it('migrates once, keeps accepted and uncertain receipts, and never schedules them', async () => {
    const a = row('a', {
      status: 'queued',
      destinationIds: ['trakt', 'webhook'],
      delivered: { trakt: 'inflight' },
    });
    const load = vi.fn(async (): Promise<LegacyLedgerSnapshot> => ({
      history: [row('b', { status: 'sent', delivered: { trakt: 'ok' } }), a],
      queue: [a],
    }));
    expect(await Promise.all([ledger.migrate(load), ledger.migrate(load)])).toEqual(
      expect.arrayContaining([true, false]),
    );
    expect(await ledger.migrate(load)).toBe(false);
    expect(await ledger.historyPage()).toEqual([
      expect.objectContaining({ id: 'b', delivered: { trakt: 'ok' } }),
      expect.objectContaining({ id: 'a', delivered: { trakt: 'uncertain' } }),
    ]);
    expect(await ledger.dueJobs(100)).toEqual([
      expect.objectContaining({ eventId: 'a', backendId: 'webhook' }),
    ]);
    expect(publish).toHaveBeenCalledTimes(1);
  });

  it('rolls back migration marker and events after an actual IDB request success followed by abort', async () => {
    const original = IDBObjectStore.prototype.add;
    let injected = false;
    vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (
      this: IDBObjectStore,
      value: unknown,
      key?: IDBValidKey,
    ) {
      const req = original.call(this, value, key);
      if (this.name === 'events' && !injected) {
        injected = true;
        req.addEventListener('success', () => this.transaction.abort(), { once: true });
      }
      return req;
    });
    const load = async () => ({ history: [row('a'), row('b')] });
    await expect(ledger.migrate(load)).rejects.toBeDefined();
    expect(injected).toBe(true);
    expect(await ledger.historyPage()).toEqual([]);
    expect(publish).not.toHaveBeenCalled();
    vi.restoreAllMocks();
    expect(await ledger.migrate(load)).toBe(true);
    expect(await ledger.historyPage()).toHaveLength(2);
  });

  it('publishes after commit and preserves the commit if the revision transport fails', async () => {
    await ledger.migrate(async () => ({ history: [row('a')] }));
    const observed = vi.fn(async () => {
      expect(await ledger.historyPage()).toEqual([expect.objectContaining({ status: 'sent' })]);
      throw new Error('notification channel unavailable');
    });
    const notifying = new Ledger(db, observed);
    expect(
      await notifying.mutate('a', (prior) => ({
        ...prior,
        event: { ...prior.event!, status: 'sent' },
      })),
    ).toBe(true);
    expect(observed).toHaveBeenCalledTimes(1);
    expect(await ledger.historyPage()).toEqual([expect.objectContaining({ status: 'sent' })]);
  });

  it('serializes concurrent occurrence transactions and uses stable keyset pages', async () => {
    await ledger.migrate(async () => ({ history: [row('a'), row('b'), row('c')] }));
    await Promise.all(
      Array.from({ length: 10 }, () =>
        ledger.mutate('a', (prior) => ({
          ...prior,
          event: { ...prior.event!, attempts: prior.event!.attempts + 1 },
        })),
      ),
    );
    const first = await ledger.historyPage(2);
    expect(first.map((event) => event.id)).toEqual(['c', 'b']);
    expect(await ledger.historyPage(2, [100, 'b'])).toEqual([
      expect.objectContaining({ id: 'a', attempts: 10 }),
    ]);
  });

  it('filters the entire ledger before applying stable keyset pagination', async () => {
    const a = row('a', { startedOnly: true, reviewTitle: 'Corrected title' });
    const b = row('b', { startedOnly: true });
    const c = row('c', { status: 'failed', lastError: 'Cancelled by user', startedOnly: true });
    const d = row('d', { state: { ...row('d').state, kind: 'anime' } });
    await ledger.migrate(async () => ({ history: [a, b, c, d] }));
    const filters = { kind: 'movie', source: 'example.com', status: 'started' } as const;
    const first = await ledger.historyPage(1, undefined, filters);
    expect(first.map((event) => event.id)).toEqual(['b']);
    expect(await ledger.historyPage(1, [100, 'b'], filters)).toEqual([a]);
    expect(await ledger.historyPage(1, [100, 'a'], filters)).toEqual([]);
    expect(await ledger.historyPage(5, undefined, { ...filters, query: 'corrected' })).toEqual([a]);
    expect(await ledger.historyPage(5, undefined, { status: 'void' })).toEqual([c]);
    expect(await ledger.historyPage(5, undefined, { source: '/watch' })).toEqual([]);
    expect(await ledger.historyCount()).toBe(4);
  });

  it('merges manual civil-day matches beyond timestamp bounds without changing cursor order', async () => {
    const first = Date.UTC(2026, 0, 10, 5);
    const second = Date.UTC(2026, 0, 10, 6, 30);
    const captureTime = Date.UTC(2026, 0, 10, 22);
    const filters = {
      since: Date.UTC(2026, 0, 10, 8),
      until: Date.UTC(2026, 0, 11, 8) - 1,
      sinceDay: '2026-01-10',
      untilDay: '2026-01-10',
    };
    function manual(i: number, day: string, at: number) {
      const id = 'manual-history-12345678-0000-4000-8000-00000000000' + i;
      const base = row(id);
      return {
        ...base,
        createdAt: at,
        manualDate: day,
        state: { ...base.state, connectorId: 'manual-history', url: '', capturedAt: at },
      };
    }
    const originalDay = manual(1, '2026-01-10', first);
    const laterOriginalDay = manual(2, '2026-01-10', second);
    const tiedManual = manual(3, '2026-01-10', captureTime);
    const followingCivilDay = manual(4, '2026-01-11', captureTime);
    const capturedToday = { ...row('video-today'), createdAt: captureTime };
    const capturedYesterday = { ...row('video-yesterday'), createdAt: second };
    await ledger.migrate(async () => ({
      history: [
        originalDay,
        laterOriginalDay,
        tiedManual,
        followingCivilDay,
        capturedToday,
        capturedYesterday,
      ],
    }));
    async function ids(limit: number, before?: [number, string]) {
      return (await ledger.historyPage(limit, before, filters)).map(({ id }) => id);
    }
    expect(await ids(2)).toEqual([capturedToday.id, tiedManual.id]);
    expect(await ids(1, [tiedManual.createdAt, tiedManual.id])).toEqual([laterOriginalDay.id]);
    expect(await ids(1, [laterOriginalDay.createdAt, laterOriginalDay.id])).toEqual([
      originalDay.id,
    ]);
    expect(await ids(2, [originalDay.createdAt, originalDay.id])).toEqual([]);
    expect(
      (await ledger.historyPage(10, undefined, { since: filters.since, until: filters.until })).map(
        ({ id }) => id,
      ),
    ).toEqual([capturedToday.id, followingCivilDay.id, tiedManual.id]);
  });

  it('reopens after abnormal close and releases a versionchange connection', async () => {
    await ledger.migrate(async () => ({ history: [row('a')] }));
    const native = await db.open();
    forceCloseDatabase(native as unknown as Parameters<typeof forceCloseDatabase>[0]);
    expect(await ledger.historyPage()).toHaveLength(1);
    expect(await db.open()).not.toBe(native);
    const upgraded = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = factory.open('omniscrobbler-ledger', 2);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error('versionchange blocked'));
    });
    upgraded.close();
  });

  it('deletes occurrence and dependent job and receipt in one transaction', async () => {
    const a = row('a', {
      status: 'queued',
      destinationIds: ['trakt', 'webhook'],
      delivered: { trakt: 'ok' },
    });
    await ledger.migrate(async () => ({ history: [a], queue: [a] }));
    expect(await ledger.delete('a')).toBe(true);
    expect(await ledger.historyPage()).toEqual([]);
    expect(await ledger.dueJobs(100)).toEqual([]);
    const count = await db.transact<number>(['receipts'], 'readonly', (tx, finish) => {
      const req = tx.objectStore('receipts').count();
      req.onsuccess = () => finish(req.result);
    });
    expect(count).toBe(0);
  });

  it('fails closed on unfrozen legacy destinations rather than guessing recipients', async () => {
    const a = row('a', { status: 'queued' });
    await expect(ledger.migrate(async () => ({ history: [a], queue: [a] }))).rejects.toThrow(
      'Unfrozen legacy queue destinations',
    );
    expect(await ledger.historyPage()).toEqual([]);
    expect(publish).not.toHaveBeenCalled();
  });
});

describe('CS-098 atomic delivery commands', () => {
  it('reviews the exact cancellation without invalidating it for independent activity', async () => {
    const first = row('review');
    const second = row('other');
    await ledger.migrate(async () => ({ history: [first, second] }));
    await ledger.enqueue({ ...first, destinationIds: ['trakt'] }, 100);
    const [shown] = await ledger.reviewHistoryEdits(['review', 'absent']);
    expect(shown?.entry.id).toBe('review');
    await ledger.enqueue({ ...second, destinationIds: ['trakt'] }, 100);
    await ledger.mutate(first.id, (prior) => ({
      ...prior,
      jobs: prior.jobs.map((job) => ({ ...job, nextAttemptAt: 200 })),
    }));
    const latest = (await ledger.reviewHistoryEdit(first.id))!;
    expect(latest.entry).toEqual(shown?.entry);
    expect(await ledger.cancel(first.id, shown!.basis)).toBe(false);
    expect(await ledger.reviewHistoryEdit(first.id)).toEqual(latest);
    await ledger.mutate(second.id, (prior) => ({
      ...prior,
      jobs: prior.jobs.map((job) => ({ ...job, nextAttemptAt: 200 })),
    }));
    expect(await ledger.cancel(first.id, latest.basis)).toBe(true);
    expect(await ledger.getEvent(first.id)).toMatchObject({ lastError: 'Cancelled by user' });
    expect(await ledger.dueJobs(200)).toEqual([expect.objectContaining({ eventId: second.id })]);
  });

  it.each(['archived', 'projection'] as const)(
    'cannot call a capture cancelled after %s delivery evidence',
    async (mode) => {
      const event = row('evidenced');
      await ledger.migrate(async () => ({ history: [event] }));
      await ledger.enqueue({ ...event, destinationIds: ['trakt'] }, 100);
      const old = (await ledger.reviewHistoryEdit(event.id))!;
      if (mode === 'archived') {
        await db.transact(['meta'], 'readwrite', (tx, finish) => {
          readRequest(
            tx,
            tx.objectStore('meta').add(
              archivedReceiptRecord({
                eventId: event.id,
                backendId: 'trakt',
                accountId: 'earlier-account',
                outcome: 'uncertain',
                outcomeAt: 99,
                attempts: 1,
              }),
            ),
            finish,
          );
        });
      } else {
        await ledger.mutate(event.id, (prior) => ({
          ...prior,
          event: { ...prior.event!, delivered: { trakt: 'uncertain' } },
        }));
      }
      const newer = (await ledger.reviewHistoryEdit(event.id))!;
      expect(await ledger.cancel(event.id, old.basis)).toBe(false);
      expect(await ledger.cancel(event.id, newer.basis)).toBe(false);
      expect(await ledger.reviewHistoryEdit(event.id)).toEqual(newer);
    },
  );

  it('commits one winning claim and never allows cancel or a competing claim afterward', async () => {
    const a = row('a');
    await ledger.migrate(async () => ({ history: [a] }));
    expect(await ledger.enqueue({ ...a, destinationIds: ['trakt'] }, 100)).toBe(true);
    expect(
      await Promise.all([
        ledger.claim('a', 'trakt', 'claim-one', 100),
        ledger.claim('a', 'trakt', 'claim-two', 100),
      ]),
    ).toEqual([true, false]);
    expect(await ledger.cancel('a')).toBe(false);
    expect(await ledger.settle('a', 'trakt', 'claim-two', { outcome: 'ok', outcomeAt: 101 })).toBe(
      false,
    );
    expect(await ledger.settle('a', 'trakt', 'claim-one', { outcome: 'ok', outcomeAt: 101 })).toBe(
      true,
    );
    expect(await ledger.historyPage()).toEqual([
      expect.objectContaining({ status: 'sent', delivered: { trakt: 'ok' } }),
    ]);
    expect(await ledger.dueJobs(1000)).toEqual([]);
  });

  it('retries only a proven preflight failure and quarantines an abandoned mutation', async () => {
    const a = row('a');
    await ledger.migrate(async () => ({ history: [a] }));
    await ledger.enqueue({ ...a, destinationIds: ['trakt'] }, 100);
    await ledger.claim('a', 'trakt', 'first', 100);
    await ledger.settle('a', 'trakt', 'first', {
      outcome: 'retry',
      outcomeAt: 101,
      nextAttemptAt: 200,
    });
    expect(await ledger.dueJobs(199)).toEqual([]);
    expect(await ledger.claim('a', 'trakt', 'second', 200)).toBe(true);
    expect(await ledger.recoverAbandonedClaim('a', 'trakt', 'second', 201)).toBe(true);
    expect(await ledger.claim('a', 'trakt', 'third', 1000)).toBe(false);
    expect(await ledger.cancel('a')).toBe(false);
    expect(await ledger.historyPage()).toEqual([
      expect.objectContaining({ status: 'failed', delivered: { trakt: 'uncertain' } }),
    ]);
  });

  it('rejects a late settlement after delete without resurrecting the event', async () => {
    const a = row('a');
    await ledger.migrate(async () => ({ history: [a] }));
    await ledger.enqueue({ ...a, destinationIds: ['trakt'] }, 100);
    await ledger.claim('a', 'trakt', 'one', 100);
    await ledger.delete('a');
    expect(await ledger.settle('a', 'trakt', 'one', { outcome: 'ok', outcomeAt: 101 })).toBe(false);
    expect(await ledger.historyPage()).toEqual([]);
    expect(await ledger.dueJobs(1000)).toEqual([]);
  });

  it('atomically captures one occurrence and closes its checkpoint on deletion', async () => {
    await ledger.migrate(async () => ({}));
    const a = row('a', { resolutionPending: true });
    const checkpoint = {
      key: 'tab:11',
      connectorId: 'fixture',
      kind: 'movie' as const,
      url: a.state.url,
      rawTitle: a.state.rawTitle,
      startedAt: 10,
      lastSeenAt: 100,
      bestProgress: 1,
      scrobbled: true,
      occurrenceId: a.id,
    };
    expect(
      await Promise.all([ledger.capture(a, checkpoint, null), ledger.capture(a, checkpoint, null)]),
    ).toEqual([true, false]);
    expect(await ledger.historyPage()).toHaveLength(1);
    await ledger.delete(a.id);
    expect(await ledger.capture(a, checkpoint, { lastSeenAt: 100, occurrenceId: a.id })).toBe(
      false,
    );
    expect(await ledger.historyPage()).toEqual([]);
  });

  it('rolls back an aborted delivery outcome and emits no committed revision', async () => {
    const a = row('a');
    await ledger.migrate(async () => ({ history: [a] }));
    await ledger.enqueue({ ...a, destinationIds: ['trakt'] }, 100);
    await ledger.claim('a', 'trakt', 'one', 100);
    const count = publish.mock.calls.length;
    const put = IDBObjectStore.prototype.add;
    vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (
      this: IDBObjectStore,
      value: unknown,
      key?: IDBValidKey,
    ) {
      const req = put.call(this, value, key);
      if (this.name === 'receipts')
        req.addEventListener('success', () => this.transaction.abort(), { once: true });
      return req;
    });
    await expect(
      ledger.settle('a', 'trakt', 'one', { outcome: 'ok', outcomeAt: 101 }),
    ).rejects.toBeDefined();
    expect(publish).toHaveBeenCalledTimes(count);
    vi.restoreAllMocks();
    expect(await ledger.cancel('a')).toBe(false);
    expect(await ledger.recoverAbandonedClaim('a', 'trakt', 'one', 102)).toBe(true);
  });
});

describe('CS-098 portable import and quota boundaries', () => {
  it.each(['added', 'deleted'] as const)(
    'rejects the entire prospective merge when a reviewed ID was %s',
    async (change) => {
      const target = row('overlap');
      await ledger.migrate(async () => ({ history: change === 'deleted' ? [target] : [] }));
      const reviewed = await ledger.reviewImportPresence(['otherwise-inserted', target.id]);
      expect([...reviewed]).toEqual(change === 'deleted' ? [target.id] : []);
      expect(await ledger.getEvent('otherwise-inserted')).toBeUndefined();
      if (change === 'added') await ledger.importHistory([target]);
      else await ledger.delete(target.id);
      const changes = publish.mock.calls.length;
      const previous = await ledger.historyPage();
      await expect(
        ledger.importHistory([row('otherwise-inserted'), target], reviewed),
      ).rejects.toThrow('History changed since the file preview. Nothing was restored.');
      expect(await ledger.historyPage()).toEqual(previous);
      expect(await ledger.getEvent('otherwise-inserted')).toBeUndefined();
      expect(await ledger.dueJobs(1000)).toEqual([]);
      expect(publish).toHaveBeenCalledTimes(changes);
    },
  );

  it('imports portable history without active jobs, preserves local IDs and rolls back on quota fault', async () => {
    const a = row('a', { status: 'sent', delivered: { trakt: 'ok' } });
    await ledger.migrate(async () => ({ history: [a] }));
    const imported = row('b', {
      status: 'queued',
      delivered: { trakt: 'inflight' },
      destinationIds: ['trakt'],
      resolutionPending: true,
    });
    expect(await ledger.importHistory([row('a'), imported])).toBe(1);
    expect(await ledger.importHistory([imported])).toBe(0);
    expect(await ledger.dueJobs(1000)).toEqual([]);
    expect(await ledger.historyPage()).toEqual([
      expect.objectContaining({ id: 'b', status: 'pending', delivered: { trakt: 'uncertain' } }),
      expect.objectContaining({ id: 'a', status: 'sent', delivered: { trakt: 'ok' } }),
    ]);
    const before = await ledger.historyPage();
    const connectionAtFailure = await db.open();
    const notified = publish.mock.calls.length;
    const add = IDBObjectStore.prototype.add;
    vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (
      this: IDBObjectStore,
      value: unknown,
      key?: IDBValidKey,
    ) {
      if (this.name === 'events' && (value as ScrobbleEvent).id === 'quota') {
        throw new DOMException('Injected quota fault', 'QuotaExceededError');
      }
      return add.call(this, value, key);
    });
    await expect(ledger.importHistory([row('first'), row('quota')])).rejects.toMatchObject({
      name: 'QuotaExceededError',
    });
    expect(await db.open()).not.toBe(connectionAtFailure);
    expect(await ledger.historyPage()).toEqual(before);
    expect(publish).toHaveBeenCalledTimes(notified);
    vi.restoreAllMocks();
    expect(await ledger.importHistory([row('first'), row('quota')])).toBe(2);
  });
});

describe('CS-098 force-sync sibling deadlines', () => {
  it('releases every first-attempt undo deadline without bypassing retry backoff', async () => {
    const a = row('multi');
    await ledger.migrate(async () => ({ history: [a] }));
    await ledger.enqueue({ ...a, destinationIds: ['trakt', 'webhook'], undoUntil: 1000 }, 100);
    expect(await ledger.claim('multi', 'trakt', 'first', 100, true)).toBe(true);
    await ledger.settle('multi', 'trakt', 'first', {
      outcome: 'retry',
      outcomeAt: 101,
      nextAttemptAt: 2000,
    });
    expect(await ledger.claim('multi', 'webhook', 'sibling', 101, true)).toBe(true);
    expect(await ledger.claim('multi', 'trakt', 'early', 101, true)).toBe(false);
  });
});

describe('CS-098 stale queue migration', () => {
  it('reconciles fully settled queue projections and preserves terminal error evidence', async () => {
    const sent = row('sent', {
      status: 'queued',
      destinationIds: ['trakt'],
      delivered: { trakt: 'ok' },
      undoUntil: 1000,
      nextAttemptAt: 1000,
    });
    const failed = row('failed', {
      status: 'queued',
      destinationIds: ['webhook'],
      delivered: { webhook: 'failed' },
      backendRetry: { webhook: { attempts: 2, outcomeAt: 500, lastError: 'HTTP 403' } },
    });
    await ledger.migrate(async () => ({ history: [sent, failed], queue: [sent, failed] }));
    expect(await ledger.dueJobs(10000)).toEqual([]);
    expect(await ledger.eventsByStatus('queued')).toEqual([]);
    expect(await ledger.getEvent('sent')).toMatchObject({
      status: 'sent',
      delivered: { trakt: 'ok' },
      undoUntil: undefined,
      nextAttemptAt: undefined,
    });
    expect(await ledger.getEvent('failed')).toMatchObject({
      status: 'failed',
      lastError: 'HTTP 403',
      backendRetry: { webhook: { attempts: 2, outcomeAt: 500, lastError: 'HTTP 403' } },
    });
    expect(await ledger.accountEvidence('webhook')).toEqual([
      expect.objectContaining({ id: 'failed', lastError: 'HTTP 403' }),
    ]);
  });
});

describe('CS-098 explicit statistics and archive limits', () => {
  it('returns a bounded newest-first sample with the true total without truncating the ledger', async () => {
    await ledger.migrate(async () => ({ history: [row('a'), row('b'), row('c')] }));
    const sample = await ledger.statisticsSample(2);
    expect(sample.total).toBe(3);
    expect(sample.events.map((event) => event.id)).toEqual(['c', 'b']);
    await expect(ledger.historySnapshot(2)).rejects.toThrow('No archive was written');
    expect(await ledger.historySnapshot(3)).toHaveLength(3);
    expect(await ledger.historyCount()).toBe(3);
  });
});

describe('reviewed all-History deletion', () => {
  async function withDelivery() {
    await ledger.migrate(async () => ({ history: [row('local')] }));
    const sending = row('outbox', { status: 'queued', destinationIds: ['simkl'] });
    await ledger.mutate(sending.id, (prior) => ({
      ...prior,
      event: sending,
      jobs: [
        {
          eventId: sending.id,
          backendId: 'simkl',
          accountId: 'fixture-account',
          status: 'pending',
          attempts: 0,
          nextAttemptAt: 100,
        },
      ],
    }));
  }

  it.each(['new entry', 'same-count edit'] as const)(
    'keeps the entire original and changed scope after a %s invalidates the review',
    async (change) => {
      await withDelivery();
      const review = await ledger.previewHistoryClear();
      expect(review).toMatchObject({ eventCount: 2, queueCount: 1, receiptCount: 0, inFlight: 0 });
      if (change === 'new entry')
        await ledger.mutate('late', (prior) => ({ ...prior, event: row('late') }));
      else
        await ledger.mutate('local', (prior) => ({
          ...prior,
          event: row('local', { corrected: true }),
        }));
      const before = await ledger.historySnapshot(20);
      const jobs = await ledger.dueJobs(100);
      const notifications = publish.mock.calls.length;
      expect(await ledger.clearReviewedHistory(review)).toBe(false);
      expect(await ledger.historySnapshot(20)).toEqual(before);
      expect(await ledger.dueJobs(100)).toEqual(jobs);
      expect(publish).toHaveBeenCalledTimes(notifications);
    },
  );

  it('rejects an existing in-flight delivery and a job claimed after review', async () => {
    await withDelivery();
    const original = await ledger.previewHistoryClear();
    expect(
      await ledger.claim('outbox', 'simkl', 'fixture-claim', 100, false, 'fixture-account'),
    ).toBe(true);
    const active = await ledger.previewHistoryClear();
    expect(active).toMatchObject({ eventCount: 2, queueCount: 1, inFlight: 1 });
    expect(await ledger.clearReviewedHistory(original)).toBe(false);
    expect(await ledger.clearReviewedHistory(active)).toBe(false);
    expect(await ledger.clearReviewedHistory({ ...active, inFlight: 0 })).toBe(false);
    expect(await ledger.jobPage('inflight', 100)).toEqual([
      expect.objectContaining({ eventId: 'outbox', claimToken: 'fixture-claim' }),
    ]);
    expect(await ledger.historyCount()).toBe(2);
  });

  it('allows session-only changes and closes only the matching playback checkpoint', async () => {
    await withDelivery();
    const review = await ledger.previewHistoryClear();
    expect(await ledger.historyProjectionRevision()).toBe(review.revision);
    const checkpoint = {
      ...row('local').state,
      bestProgress: 0.5,
      startedAt: 50,
      lastSeenAt: 100,
      scrobbled: false,
      occurrenceId: 'local',
    };
    expect(
      await ledger.changeSessions(() => ({
        sessions: { old: checkpoint, unrelated: { ...checkpoint, occurrenceId: 'other' } },
      })),
    ).toBe(true);
    expect(await ledger.previewHistoryClear()).toEqual(review);
    expect(await ledger.historyProjectionRevision()).toBe(review.revision);
    expect(
      await Promise.all([ledger.clearReviewedHistory(review), ledger.clearReviewedHistory(review)]),
    ).toEqual([true, false]);
    expect(await ledger.historyProjectionRevision()).toBeGreaterThan(review.revision);
    expect(await ledger.historyCount()).toBe(0);
    expect(await ledger.dueJobs(100)).toEqual([]);
    expect(await ledger.sessionSnapshot()).toMatchObject({
      old: { scrobbled: true },
      unrelated: { scrobbled: false },
    });
  });

  it('rolls back a fault after the History clear is issued without publishing a change', async () => {
    await withDelivery();
    const review = await ledger.previewHistoryClear();
    const original = IDBObjectStore.prototype.clear;
    const spy = vi.spyOn(IDBObjectStore.prototype, 'clear').mockImplementation(function (
      this: IDBObjectStore,
    ) {
      if (this.name === 'receipts')
        throw new DOMException('Injected clear fault', 'QuotaExceededError');
      return original.call(this);
    });
    const notices = publish.mock.calls.length;
    await expect(ledger.clearReviewedHistory(review)).rejects.toMatchObject({
      name: 'QuotaExceededError',
    });
    spy.mockRestore();
    expect(await ledger.previewHistoryClear()).toEqual(review);
    expect(await ledger.historyCount()).toBe(2);
    expect(await ledger.dueJobs(100)).toHaveLength(1);
    expect(publish).toHaveBeenCalledTimes(notices);
  });
});

describe('History storage and retention', () => {
  const older = Date.parse('2025-02-28T23:59:59Z');
  const day = '2025-03-01';
  const local = (id: string, extra: Partial<ScrobbleEvent> = {}) =>
    row(id, { createdAt: older, resolutionPending: false, ...extra });

  it('previews just local rows before cutoff and changes nothing without explicit deletion', async () => {
    const manual = buildManualHistoryRecord(
      'manual-history-1c08e9e0-9423-4bc9-8fd4-70ea857c48d6',
      manualHistoryInput({ title: 'Manual civil date', kind: 'movie', date: '2025-02-28' }),
      Date.parse('2025-03-01T01:30:00Z'),
    );
    const protectedRows = [
      local('cutoff', { createdAt: older + 1000 }),
      local('started', { startedOnly: true }),
      local('resolving', { resolutionPending: true }),
      local('unclassified', { resolutionPending: undefined }),
      local('review', { status: 'needs-confirmation' }),
      local('verified', { status: 'sent', delivered: { trakt: 'ok' } }),
      local('uncertain', { delivered: { trakt: 'uncertain' } }),
      local('destination', { destinationIds: ['trakt'] }),
      local('attempted', { attempts: 1 }),
      local('queue', { status: 'queued', destinationIds: ['trakt'] }),
      local('witness', {
        state: { ...row('witness').state, connectorId: 'mangadex', kind: 'manga' },
      }),
      local('archive'),
      local('audit'),
      local('revision'),
    ];
    await ledger.migrate(async () => ({
      history: [local('local'), manual, ...protectedRows],
      queue: [protectedRows.find((item) => item.id === 'queue')!],
    }));
    await db.transact(['meta', 'revisions'], 'readwrite', (tx, finish) => {
      tx.objectStore('meta').put(
        archivedReceiptRecord({
          eventId: 'archive',
          backendId: 'trakt',
          accountId: 'fixture',
          outcome: 'ok',
          outcomeAt: older,
          attempts: 1,
        }),
      );
      tx.objectStore('meta').put({ key: triageAuditKey('audit', 'fixture'), version: 1 });
      tx.objectStore('revisions').put({ eventId: 'revision', revision: 1 });
      finish(null);
    });
    const plan = await ledger.previewLocalHistoryRetention(day);
    expect(plan.items.map(({ id, date, source }) => ({ id, date, source }))).toEqual([
      { id: 'local', date: '2025-02-28', source: 'capture' },
      { id: manual.id, date: '2025-02-28', source: 'manual' },
    ]);
    expect(plan.total).toBe(16);
    expect(plan.total).toBe(await ledger.historyCount());
    expect(plan.bytes).toBeGreaterThan(0);
    expect(publish).toHaveBeenCalledTimes(1);
    const dependentSnapshot = () => {
      const stores = ['queue', 'receipts', 'sessions', 'revisions', 'meta'] as const;
      return db.transact(stores, 'readonly', (tx, finish) => {
        const records: unknown[][] = [];
        for (const [i, name] of stores.entries()) {
          readRequest(tx, tx.objectStore(name).getAll(), (rows) => {
            records[i] = rows.filter((row) => name !== 'meta' || row.key !== 'revision');
            if (i === stores.length - 1) finish(records);
          });
        }
      });
    };
    const before = await dependentSnapshot();
    expect(await ledger.commitLocalHistoryRetention(plan)).toBe(2);
    expect((await ledger.historySnapshot(200)).map(({ id }) => id).sort()).toEqual(
      protectedRows.map(({ id }) => id).sort(),
    );
    expect(await dependentSnapshot()).toEqual(before);
    expect(publish).toHaveBeenCalledTimes(2);
  });

  it('rejects stale members of a preview atomically while leaving new and other rows out', async () => {
    await ledger.migrate(async () => ({ history: [local('a'), local('b')] }));
    const preview = await ledger.previewLocalHistoryRetention(day);
    await ledger.mutate('b', (prior) => ({
      ...prior,
      event: { ...prior.event!, state: { ...prior.event!.state, rawTitle: 'Edited' } },
    }));
    expect(await ledger.commitLocalHistoryRetention(preview)).toBeNull();
    expect(await ledger.getEvent('a')).toBeDefined();
    const current = await ledger.previewLocalHistoryRetention(day);
    await db.transact(['queue'], 'readwrite', (tx, finish) => {
      tx.objectStore('queue').put({
        eventId: 'b',
        backendId: 'trakt',
        status: 'pending',
        nextAttemptAt: 999,
        attempts: 0,
      });
      finish(null);
    });
    expect(await ledger.commitLocalHistoryRetention(current)).toBeNull();
    expect(await ledger.getEvent('a')).toBeDefined();
    expect(await ledger.dueJobs(999)).toHaveLength(1);
    const fresh = await ledger.previewLocalHistoryRetention(day);
    await ledger.mutate('new', (prior) => ({ ...prior, event: local('new') }));
    expect(await ledger.commitLocalHistoryRetention(fresh)).toBe(1);
    expect(await ledger.getEvent('new')).toBeDefined();
    expect(await ledger.getEvent('b')).toBeDefined();
  });

  it('rolls back a partially issued delete batch and never publishes a false commit', async () => {
    await ledger.migrate(async () => ({ history: [local('a'), local('b')] }));
    const plan = await ledger.previewLocalHistoryRetention(day);
    expect(plan.items.map(({ id }) => id)).toEqual(['a', 'b']);
    const remove = IDBObjectStore.prototype.delete;
    const spy = vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementation(function (
      this: IDBObjectStore,
      key,
    ) {
      if (this.name === 'events' && key === 'b')
        throw new DOMException('Injected write fault', 'QuotaExceededError');
      return remove.call(this, key);
    });
    await expect(ledger.commitLocalHistoryRetention(plan)).rejects.toMatchObject({
      name: 'QuotaExceededError',
    });
    spy.mockRestore();
    expect(await ledger.historyCount()).toBe(2);
    expect(await ledger.getEvent('a')).toBeDefined();
    expect(publish).toHaveBeenCalledTimes(1);
  });

  it('bounds each explicit removal and rejects invalid dates or duplicate preview members', async () => {
    await ledger.migrate(async () => ({
      history: Array.from({ length: 105 }, (_, i) => local(String(i).padStart(3, '0'))),
    }));
    await expect(ledger.previewLocalHistoryRetention('2025-02-29')).rejects.toThrow('valid UTC');
    const plan = await ledger.previewLocalHistoryRetention(day);
    expect(plan.items).toHaveLength(100);
    expect(plan.more).toBe(true);
    expect(
      await ledger.commitLocalHistoryRetention({
        ...plan,
        items: [plan.items[0]!, plan.items[0]!],
      }),
    ).toBeNull();
    expect(await ledger.historyCount()).toBe(105);
    expect(await ledger.commitLocalHistoryRetention(plan)).toBe(100);
    expect(await ledger.commitLocalHistoryRetention(plan)).toBeNull();
    expect((await ledger.previewLocalHistoryRetention(day)).items.map(({ id }) => id)).toEqual([
      '100',
      '101',
      '102',
      '103',
      '104',
    ]);
  });
});
