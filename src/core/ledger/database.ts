/** CS-098: native IndexedDB primitives. No browser.storage or network I/O in transactions. */
export const LEDGER_NAME = 'omniscrobbler-ledger';
export const LEDGER_VERSION = 1;
export const LEDGER_STORES = [
  'events',
  'queue',
  'receipts',
  'sessions',
  'works',
  'units',
  'revisions',
  'meta',
] as const;
export type LedgerStore = (typeof LEDGER_STORES)[number];
const abortReasons = new WeakMap<IDBTransaction, unknown>();

function createSchema(db: IDBDatabase): void {
  const events = db.createObjectStore('events', { keyPath: 'id' });
  events.createIndex('byCreatedAt', ['createdAt', 'id']);
  events.createIndex('byStatus', ['status', 'createdAt', 'id']);
  const queue = db.createObjectStore('queue', { keyPath: ['eventId', 'backendId'] });
  queue.createIndex('byEventId', 'eventId');
  queue.createIndex('byDue', ['status', 'nextAttemptAt', 'eventId', 'backendId']);
  queue.createIndex('byBackendDue', ['backendId', 'status', 'nextAttemptAt', 'eventId']);
  queue.createIndex('byBackendOutcome', ['backendId', 'outcomeAt', 'eventId']);
  const receipts = db.createObjectStore('receipts', { keyPath: ['eventId', 'backendId'] });
  receipts.createIndex('byEventId', 'eventId');
  receipts.createIndex('byBackendOutcome', ['backendId', 'outcomeAt', 'eventId']);
  receipts.createIndex('byBackendResult', ['backendId', 'outcome', 'outcomeAt', 'eventId']);
  const sessions = db.createObjectStore('sessions', { keyPath: 'key' });
  sessions.createIndex('byOccurrence', 'occurrenceId');
  sessions.createIndex('byLastSeenAt', 'lastSeenAt');
  db.createObjectStore('works', { keyPath: 'id' });
  const units = db.createObjectStore('units', { keyPath: 'id' });
  units.createIndex('byWork', 'workId');
  db.createObjectStore('revisions', { keyPath: ['eventId', 'revision'] });
  db.createObjectStore('meta', { keyPath: 'key' });
}

/** One connection cache per extension realm. A blocked request cannot later become the cache. */
export class LedgerDatabase {
  private connection?: Promise<IDBDatabase>;
  private handle?: IDBDatabase;

  constructor(
    private readonly factory: IDBFactory,
    private readonly name = LEDGER_NAME,
  ) {}

  open(): Promise<IDBDatabase> {
    if (this.connection) return this.connection;
    const opening = new Promise<IDBDatabase>((resolve, reject) => {
      const req = this.factory.open(this.name, LEDGER_VERSION);
      let rejected = false;
      req.onupgradeneeded = (event) => {
        if (event.oldVersion === 0) createSchema(req.result);
      };
      req.onblocked = () => {
        rejected = true;
        reject(new Error('Ledger upgrade blocked by another open extension context'));
      };
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        if (rejected || this.connection !== opening) {
          db.close();
          reject(new Error('Ledger connection superseded'));
          return;
        }
        this.handle = db;
        const invalidate = () => {
          if (this.handle !== db) return;
          this.handle = undefined;
          this.connection = undefined;
        };
        db.onversionchange = () => {
          db.close();
          invalidate();
        };
        db.onclose = invalidate;
        resolve(db);
      };
    });
    this.connection = opening;
    void opening.catch(() => {
      if (this.connection === opening) this.connection = undefined;
    });
    return opening;
  }

  close(): void {
    this.handle?.close();
    this.handle = undefined;
    this.connection = undefined;
  }

  async transact<T>(
    stores: readonly LedgerStore[],
    mode: 'readonly' | 'readwrite',
    start: (tx: IDBTransaction, finish: (result: T) => void) => void,
  ): Promise<T> {
    const db = await this.open();
    let tx: IDBTransaction;
    try {
      tx =
        mode === 'readwrite'
          ? db.transaction([...stores], mode, { durability: 'strict' })
          : db.transaction([...stores], mode);
    } catch (error) {
      if (mode !== 'readwrite' || !(error instanceof TypeError)) throw error;
      tx = db.transaction([...stores], mode);
    }
    return new Promise<T>((resolve, reject) => {
      let result: T;
      let ready = false;
      let failure: unknown;
      tx.oncomplete = () => {
        if (failure !== undefined) reject(failure);
        else if (ready) resolve(result);
        else reject(new Error('Ledger transaction completed without a result'));
      };
      tx.onerror = (event) => {
        // Do not prevent the default abort. Reject only when rollback is complete.
        failure ??= (event.target as IDBRequest | null)?.error ?? tx.error;
      };
      tx.onabort = () => {
        const reason =
          abortReasons.get(tx) ??
          failure ??
          tx.error ??
          new DOMException('Ledger transaction aborted', 'AbortError');
        // Firefox can leave this connection unable to write after a quota abort, even after
        // storage is reclaimed. The aborted action still fails and is never replayed. A later
        // explicit action can open a fresh connection without reloading the Options document.
        if (
          mode === 'readwrite' &&
          this.handle === db &&
          reason instanceof DOMException &&
          reason.name === 'QuotaExceededError'
        ) {
          this.close();
        }
        reject(reason);
      };
      try {
        start(tx, (value) => {
          result = value;
          ready = true;
        });
      } catch (error) {
        failure = error;
        tx.abort();
      }
    });
  }
}

/** Execute request continuations synchronously in the active request event. */
export function readRequest<T>(
  tx: IDBTransaction,
  request: IDBRequest<T>,
  consume: (value: T) => void,
): void {
  request.onsuccess = () => {
    try {
      consume(request.result);
    } catch (error) {
      abortReasons.set(tx, error);
      tx.abort();
    }
  };
}

/** Bounded indexed cursor traversal; no getAll or external awaits. */
export function scan<T>(
  tx: IDBTransaction,
  source: IDBObjectStore | IDBIndex,
  range: IDBKeyRange | null,
  direction: IDBCursorDirection,
  limit: number,
  finish: (rows: T[]) => void,
): void {
  const rows: T[] = [];
  const req = source.openCursor(range, direction);
  readRequest(tx, req, function next(cursor: IDBCursorWithValue | null) {
    if (!cursor || rows.length >= limit) {
      finish(rows);
      return;
    }
    rows.push(cursor.value as T);
    if (rows.length === limit) finish(rows);
    else cursor.continue();
  });
}
