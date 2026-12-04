import { LedgerDatabase, readRequest, scan } from '../ledger/database';
import type { HardeningDependencies, ScratchLease } from './hardening-contract';

const PREFIX = 'cs-104:scratch:';
const EPOCH = 'cs-104:scratch-epoch';
const NAME = 'omniscrobbler-cs104-scratch-';
const PAGE = 64;
export const SCRATCH_TTL = 5 * 60_000;

interface LeaseRow extends ScratchLease {
  readonly key: string;
  readonly deleting?: boolean;
}

export function restorePrefix(name: string): string {
  return 'cs-104:restore:' + name + ':';
}

export function prefixRange(prefix: string): IDBKeyRange {
  return IDBKeyRange.bound(prefix, prefix.slice(0, -1) + ';', false, true);
}

function lockName(name: string): string {
  return 'omni:scratch:' + name;
}

function validName(name: string): boolean {
  return name.startsWith(NAME) && /^[a-f0-9-]{36}$/.test(name.slice(NAME.length));
}

function availableLocks(): LockManager | undefined {
  return typeof navigator !== 'undefined' && typeof navigator.locks?.request === 'function'
    ? navigator.locks
    : undefined;
}

async function ifAvailable<T>(name: string, action: () => Promise<T>): Promise<T | undefined> {
  const locks = availableLocks();
  if (locks) {
    return locks.request(lockName(name), { ifAvailable: true }, (lock) =>
      lock ? action() : undefined,
    );
  }
  // Unit fixtures have no browser lock manager. Never delete without a lock in production.
  if (import.meta.env.MODE === 'test') return action();
  return undefined;
}

export function createScratchRegistry({ database, factory, now, leaseMs }: HardeningDependencies) {
  function allocate(name: string, previous?: ScratchLease): Promise<ScratchLease | undefined> {
    if (!validName(name)) return Promise.reject(new Error('Invalid scratch name'));
    return database.transact<ScratchLease | undefined>(['meta'], 'readwrite', (tx, finish) => {
      const store = tx.objectStore('meta');
      readRequest(tx, store.get(PREFIX + name), (row: LeaseRow | undefined) => {
        if (previous ? !row || row.deleting || row.epoch !== previous.epoch : row !== undefined) {
          finish(undefined);
          return;
        }
        readRequest(tx, store.get(EPOCH), (counter: { value: number } | undefined) => {
          const epoch = (counter?.value ?? 0) + 1;
          const expiresAt = Math.max(now() + leaseMs, row?.expiresAt ?? 0);
          if (!Number.isSafeInteger(epoch) || !Number.isSafeInteger(expiresAt))
            throw new Error('Invalid scratch lease clock');
          const lease = { name, epoch, expiresAt };
          store.put({ key: EPOCH, value: epoch });
          store.put({ key: PREFIX + name, ...lease });
          finish(lease);
        });
      });
    });
  }

  async function acquireScratch(name = NAME + crypto.randomUUID()): Promise<ScratchLease> {
    const lease = await allocate(name);
    if (!lease) throw new Error('Scratch name already registered');
    const scratch = new LedgerDatabase(factory, name);
    try {
      await scratch.open();
    } finally {
      scratch.close();
    }
    return lease;
  }

  function renewScratch(lease: ScratchLease): Promise<ScratchLease | undefined> {
    return allocate(lease.name, lease);
  }

  async function remove(lease: ScratchLease, expiredOnly: boolean): Promise<boolean> {
    if (!validName(lease.name)) return false;
    const key = PREFIX + lease.name;
    const claimed = await database.transact<boolean>(['meta'], 'readwrite', (tx, finish) => {
      const store = tx.objectStore('meta');
      readRequest(tx, store.get(key), (row: LeaseRow | undefined) => {
        if (
          !row ||
          row.epoch !== lease.epoch ||
          (expiredOnly && !row.deleting && row.expiresAt > now())
        ) {
          finish(false);
          return;
        }
        store.put({ ...row, deleting: true });
        finish(true);
      });
    });
    if (!claimed) return false;
    const deleted = await new Promise<boolean>((resolve) => {
      const request = factory.deleteDatabase(lease.name);
      request.onsuccess = () => resolve(true);
      request.onerror = () => resolve(false);
      request.onblocked = () => resolve(false);
    });
    if (!deleted) return false;
    await database.transact(['meta'], 'readwrite', (tx, finish) => {
      const store = tx.objectStore('meta');
      readRequest(tx, store.get(key), (row: LeaseRow | undefined) => {
        if (row?.deleting && row.epoch === lease.epoch) {
          store.delete(prefixRange(restorePrefix(lease.name)));
          store.delete(key);
        }
        finish(undefined);
      });
    });
    return true;
  }

  async function releaseScratch(lease: ScratchLease): Promise<boolean> {
    return (await ifAvailable(lease.name, () => remove(lease, false))) ?? false;
  }

  async function sweepScratch(): Promise<readonly string[]> {
    const removed: string[] = [];
    let after = PREFIX;
    for (;;) {
      const range = IDBKeyRange.bound(after, PREFIX.slice(0, -1) + ';', true, true);
      const rows = await database.transact<LeaseRow[]>(['meta'], 'readonly', (tx, finish) => {
        scan<LeaseRow>(tx, tx.objectStore('meta'), range, 'next', PAGE, finish);
      });
      for (const row of rows) {
        if (row.key !== PREFIX + row.name || !validName(row.name)) continue;
        if (!row.deleting && row.expiresAt > now()) continue;
        if (await ifAvailable(row.name, () => remove(row, true))) removed.push(row.name);
      }
      const tail = rows.at(-1);
      if (rows.length < PAGE || !tail) return removed;
      after = tail.key;
    }
  }

  async function hold() {
    const name = NAME + crypto.randomUUID();
    const locks = availableLocks();
    if (!locks && import.meta.env.MODE !== 'test')
      throw new Error('Safe cross-context scratch ownership is unavailable');
    let unlock: () => void = () => {};
    const lifetime = new Promise<void>((resolve) => {
      unlock = resolve;
    });
    let open: (lease: ScratchLease) => void = () => {};
    let fail: (reason: unknown) => void = () => {};
    const acquired = new Promise<ScratchLease>((resolve, reject) => {
      open = resolve;
      fail = reject;
    });
    const run = async () => {
      open(await acquireScratch(name));
      await lifetime;
    };
    const holding = locks ? locks.request(lockName(name), run) : run();
    void holding.catch(fail);
    let lease = await acquired;
    const scratch = new LedgerDatabase(factory, name);
    let closed = false;
    let renewal = Promise.resolve();
    return {
      name,
      database: scratch,
      renew() {
        const pending = renewal.then(async () => {
          if (closed) throw new Error('Scratch ownership closed');
          const next = await renewScratch(lease);
          if (!next) throw new Error('Scratch lease lost');
          lease = next;
        });
        renewal = pending.catch(() => {});
        return pending;
      },
      async dispose() {
        if (closed) return;
        closed = true;
        await renewal;
        scratch.close();
        try {
          await remove(lease, false);
        } finally {
          unlock();
          await holding;
        }
      },
    };
  }

  return { acquireScratch, renewScratch, releaseScratch, sweepScratch, hold };
}

export type ScratchRegistry = ReturnType<typeof createScratchRegistry>;
export type OwnedScratch = Awaited<ReturnType<ScratchRegistry['hold']>>;
