import { browser } from 'wxt/browser';
import type { ScrobbleEvent } from '../../types';
import { LedgerDatabase } from './database';
import { Ledger, type LegacyLedgerSnapshot } from './ledger';
import { publishLedgerRevision } from './revision';
import { createScratchRegistry, SCRATCH_TTL } from '../hardening/scratch';

/** Historical storage-only unit fixtures do not supply IndexedDB. Production never falls back. */
export function usesLedger(): boolean {
  return import.meta.env.MODE !== 'test' || typeof indexedDB !== 'undefined';
}

const LEGACY_KEYS = ['history', 'queue', 'receipts', 'sessions', 'session'];
export const HISTORY_SNAPSHOT_LIMIT = 25_000;

let factory: IDBFactory | undefined;
let instance: Ledger | undefined;
let database: LedgerDatabase | undefined;
let ready: Promise<void> | undefined;
let lastScratchSweep = 0;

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
    lastScratchSweep = 0;
  }
  const ledger = instance;
  if (!ready) {
    const load = async () => {
      await ledger.migrate(async () => {
        const values = await browser.storage.local.get(LEGACY_KEYS);
        return values as LegacyLedgerSnapshot;
      });
      // migrate() resolves only after the marker and all records commit, or after
      // reading an already committed marker. Retry cleanup on every new boot.
      // A failed scrub blocks the ready fence; never reimport a committed snapshot.
      await browser.storage.local.remove(LEGACY_KEYS);
      const remaining = await browser.storage.local.get(LEGACY_KEYS);
      if (Object.keys(remaining).length) {
        throw new Error('Ledger migrated, but legacy storage cleanup is incomplete');
      }
      await ledger.backfillMangaMarkers();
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
  const source = database;
  const at = Date.now();
  if (
    source &&
    import.meta.env.MODE !== 'test' &&
    (at < lastScratchSweep || at - lastScratchSweep >= 60_000)
  ) {
    lastScratchSweep = at;
    // Startup and subsequent ledger use retry expired scratch cleanup without blocking readiness.
    void createScratchRegistry({
      database: source,
      factory: current,
      now: Date.now,
      leaseMs: SCRATCH_TTL,
    })
      .sweepScratch()
      .catch(() => {});
  }
  return ledger;
}

/** Streaming readers share the same committed migration fence as other ledger consumers. */
export async function applicationLedgerDatabase(): Promise<LedgerDatabase> {
  await applicationLedger();
  if (!database) throw new Error('Ledger database unavailable');
  return database;
}

/** Bounded compatibility snapshot only for legacy archive consumers. No silent truncation. */
export async function historySnapshot(
  ledger: Ledger,
  max = HISTORY_SNAPSHOT_LIMIT,
): Promise<ScrobbleEvent[]> {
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
