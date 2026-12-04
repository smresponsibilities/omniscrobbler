import 'fake-indexeddb/auto';
import { IDBFactory, forceCloseDatabase } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScrobbleEvent } from '../../types';
import { LedgerDatabase } from './database';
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
let publish: ReturnType<typeof vi.fn>;

beforeEach(() => {
  factory = new IDBFactory();
  db = new LedgerDatabase(factory);
  publish = vi.fn();
  ledger = new Ledger(db, publish);
});

afterEach(() => {
  vi.restoreAllMocks();
  db.close();
});

describe('CS-098 foundation', () => {
  it('creates the full v1 schema and bounded compound indexes', async () => {
    const native = await db.open();
    expect([...native.objectStoreNames].sort()).toEqual(
      ['events', 'queue', 'receipts', 'sessions', 'works', 'units', 'revisions', 'meta'].sort(),
    );
    const tx = native.transaction(['events', 'queue', 'receipts']);
    expect(tx.objectStore('events').index('byCreatedAt').keyPath).toEqual(['createdAt', 'id']);
    expect(tx.objectStore('queue').index('byBackendDue').keyPath).toEqual(
      ['backendId', 'status', 'nextAttemptAt', 'eventId'],
    );
    expect(tx.objectStore('receipts').index('byEventId').keyPath).toBe('eventId');
  });

  it('migrates once, keeps accepted and uncertain receipts, and never schedules them', async () => {
    const a = row('a', { status: 'queued', destinationIds: ['trakt', 'webhook'], delivered: { trakt: 'inflight' } });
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
    expect(await notifying.mutate('a', (prior) => ({
      ...prior,
      event: { ...prior.event!, status: 'sent' },
    }))).toBe(true);
    expect(observed).toHaveBeenCalledTimes(1);
    expect(await ledger.historyPage()).toEqual([expect.objectContaining({ status: 'sent' })]);
  });

  it('serializes concurrent occurrence transactions and uses stable keyset pages', async () => {
    await ledger.migrate(async () => ({ history: [row('a'), row('b'), row('c')] }));
    await Promise.all(Array.from({ length: 10 }, () =>
      ledger.mutate('a', (prior) => ({
        ...prior,
        event: { ...prior.event!, attempts: prior.event!.attempts + 1 },
      })),
    ));
    const first = await ledger.historyPage(2);
    expect(first.map((event) => event.id)).toEqual(['c', 'b']);
    expect(await ledger.historyPage(2, [100, 'b'])).toEqual([
      expect.objectContaining({ id: 'a', attempts: 10 }),
    ]);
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
    const a = row('a', { status: 'queued', destinationIds: ['trakt', 'webhook'], delivered: { trakt: 'ok' } });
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
