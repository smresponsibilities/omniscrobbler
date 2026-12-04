import { browser } from 'wxt/browser';
import type { ScrobbleEvent } from '../../types';
import { LedgerDatabase } from './database';
import { Ledger, type LegacyLedgerSnapshot } from './ledger';
import { publishLedgerRevision } from './revision';

/** Historical storage-only unit fixtures do not supply IndexedDB. Production never falls back. */
export function usesLedger(): boolean {
  return import.meta.env.MODE !== 'test' || typeof indexedDB !== 'undefined';
}

let factory: IDBFactory | undefined;
let instance: Ledger | undefined;
let database: LedgerDatabase | undefined;
let ready: Promise<void> | undefined;

/** Every trusted extension context awaits the same persisted migration fence. */
export async function applicationLedger(): Promise<Ledger> {
  if (!usesLedger()) throw new Error('IndexedDB is required for the ledger');
  const current = globalThis.indexedDB;
  if (!current) throw new Error('IndexedDB unavailable; local data remains unchanged');
  if (factory !== current || !instance) {
    database?.close();
    factory = current;
    database = new LedgerDatabase(current);
    instance = new Ledger(database, publishLedgerRevision);
    ready = undefined;
  }
  const ledger = instance;
  if (!ready) {
    const load = async () => {
      await ledger.migrate(async () => {
        const values = await browser.storage.local.get([
          'history',
          'queue',
          'receipts',
          'sessions',
          'session',
        ]);
        return values as LegacyLedgerSnapshot;
      });
    };
    const opening =
      typeof navigator !== 'undefined' && typeof navigator.locks?.request === 'function'
        ? navigator.locks.request('omni:ledger:migration', load)
        : load();
    ready = opening;
    void opening.catch(() => {
      if (ready === opening) ready = undefined;
    });
  }
  await ready;
  return ledger;
}

/** Bounded compatibility snapshot only for legacy archive consumers. No silent truncation. */
export async function historySnapshot(ledger: Ledger, max = 25_000): Promise<ScrobbleEvent[]> {
  return ledger.historySnapshot(max);
}

export async function queueProjection(ledger: Ledger): Promise<ScrobbleEvent[]> {
  const rows: ScrobbleEvent[] = [];
  for (const status of ['queued', 'failed'] as const) {
    let cursor: [number, string] | undefined;
    for (;;) {
      const page = await ledger.eventsByStatus(status, 100, cursor);
      for (const row of page) {
        if (row.destinationIds?.length && row.lastError !== 'Cancelled by user') rows.push(row);
      }
      if (rows.length > 25_000) throw new Error('Queue exceeds compatibility view limit');
      if (page.length < 100) break;
      const tail = page.at(-1)!;
      cursor = [tail.createdAt, tail.id];
    }
  }
  return rows;
}
