import type { ScrobbleEvent, TrackerSession } from '../../types';
import { LedgerDatabase, readRequest, scan } from './database';

export interface LedgerJob {
  eventId: string;
  backendId: string;
  status: 'pending' | 'inflight';
  nextAttemptAt: number;
  attempts: number;
  claimToken?: string;
  claimedAt?: number;
}

export interface LedgerReceipt {
  eventId: string;
  backendId: string;
  outcome: 'ok' | 'failed' | 'uncertain';
  outcomeAt: number;
  attempts: number;
  lastError?: string;
  claimToken?: string;
}

export interface LedgerSession extends TrackerSession {
  key: string;
}

export interface LegacyLedgerSnapshot {
  history?: ScrobbleEvent[];
  queue?: ScrobbleEvent[];
  receipts?: LedgerReceipt[];
  sessions?: Record<string, TrackerSession>;
  session?: TrackerSession;
}

type Revision = { key: string; value: number };
type Cursor = [createdAt: number, id: string];
type Occurrence = {
  event: ScrobbleEvent | undefined;
  jobs: LedgerJob[];
  receipts: LedgerReceipt[];
  sessions: LedgerSession[];
};

const MUTATION_STORES = ['events', 'queue', 'receipts', 'sessions', 'revisions', 'meta'] as const;
const INTERRUPTED = 'Delivery interrupted before confirmation; outcome uncertain';

function validEvent(row: ScrobbleEvent): boolean {
  return Boolean(
    row &&
      typeof row.id === 'string' &&
      row.id.length &&
      Number.isSafeInteger(row.createdAt) &&
      row.createdAt >= 0 &&
      row.state &&
      row.delivered &&
      typeof row.delivered === 'object' &&
      ['pending', 'queued', 'failed', 'sent', 'needs-confirmation'].includes(row.status),
  );
}

function validBackend(id: string): boolean {
  return /^[a-z][a-z0-9-]{0,63}$/.test(id);
}

function cancelled(event: ScrobbleEvent): boolean {
  return event.status === 'failed' && event.lastError === 'Cancelled by user';
}

function receiptRank(outcome: LedgerReceipt['outcome']): number {
  return outcome === 'ok' ? 3 : outcome === 'uncertain' ? 2 : 1;
}

function mergeReceipt(map: Map<string, LedgerReceipt>, receipt: LedgerReceipt): void {
  const key = JSON.stringify([receipt.eventId, receipt.backendId]);
  const old = map.get(key);
  if (
    !old ||
    receiptRank(receipt.outcome) > receiptRank(old.outcome) ||
    (receipt.outcome === old.outcome && receipt.outcomeAt >= old.outcomeAt)
  ) {
    map.set(key, receipt);
  }
}

/** Prepare the bounded legacy snapshot outside a transaction. Contradictions fail closed. */
export function prepareMigration(input: LegacyLedgerSnapshot) {
  const events = new Map<string, ScrobbleEvent>();
  const queued = new Map<string, ScrobbleEvent>();
  const receipts = new Map<string, LedgerReceipt>();
  const jobs: LedgerJob[] = [];
  for (const raw of [...(input.history ?? []), ...(input.queue ?? [])]) {
    if (!validEvent(raw)) throw new Error('Invalid legacy ledger event; preserve original snapshot');
    const event = structuredClone(raw);
    const prior = events.get(event.id);
    if (!prior || !cancelled(prior)) events.set(event.id, { ...prior, ...event });
    for (const [backendId, value] of Object.entries(event.delivered)) {
      if (!validBackend(backendId)) throw new Error('Invalid legacy backend identity');
      if (value === undefined) continue;
      if (!['inflight', 'uncertain', 'ok', 'failed'].includes(value)) {
        throw new Error('Invalid legacy delivery outcome');
      }
      const retry = event.backendRetry?.[backendId];
      mergeReceipt(receipts, {
        eventId: event.id,
        backendId,
        outcome: value === 'inflight' ? 'uncertain' : value,
        outcomeAt: retry?.outcomeAt ?? retry?.claimedAt ?? event.createdAt,
        attempts: retry?.attempts ?? event.attempts,
        ...(value === 'inflight' ? { lastError: INTERRUPTED } : {}),
      });
    }
  }
  for (const row of input.queue ?? []) queued.set(row.id, row);
  for (const receipt of input.receipts ?? []) {
    if (
      !events.has(receipt.eventId) ||
      !validBackend(receipt.backendId) ||
      !['ok', 'failed', 'uncertain'].includes(receipt.outcome) ||
      !Number.isSafeInteger(receipt.outcomeAt) ||
      receipt.outcomeAt < 0
    ) {
      throw new Error('Invalid legacy receipt; preserve original snapshot');
    }
    mergeReceipt(receipts, structuredClone(receipt));
  }
  for (const row of receipts.values()) {
    const event = events.get(row.eventId)!;
    event.delivered[row.backendId] = row.outcome;
    event.backendRetry = {
      ...event.backendRetry,
      [row.backendId]: {
        attempts: row.attempts,
        outcomeAt: row.outcomeAt,
        ...(row.lastError ? { lastError: row.lastError } : {}),
      },
    };
  }
  for (const [id, row] of queued) {
    const event = events.get(id)!;
    if (cancelled(event) || row.status !== 'queued' || event.status === 'sent') continue;
    // An old unresolved destination list is retained as historical intent, not expanded
    // against whatever account happens to be connected at migration time.
    if (!row.destinationIds?.length || row.expandDestinations) {
      throw new Error('Unfrozen legacy queue destinations require explicit migration review');
    }
    for (const backendId of new Set(row.destinationIds)) {
      if (!validBackend(backendId)) throw new Error('Invalid legacy destination');
      if (receipts.has(JSON.stringify([id, backendId]))) continue;
      const retry = row.backendRetry?.[backendId];
      jobs.push({
        eventId: id,
        backendId,
        status: 'pending',
        nextAttemptAt: Math.max(row.undoUntil ?? 0, retry?.nextAttemptAt ?? row.nextAttemptAt ?? 0),
        attempts: retry?.attempts ?? row.attempts,
      });
    }
    if (!jobs.some((job) => job.eventId === id) && Object.values(event.delivered).includes('uncertain')) {
      event.status = 'failed';
    }
  }
  const sessions = Object.entries(input.sessions ?? {}).map(([key, value]) => ({ ...value, key }));
  if (input.session) {
    const old = input.session;
    const key = 'origin:' + new URL(old.url).origin + ':' + old.connectorId;
    if (!sessions.some((session) => session.key === key)) sessions.push({ ...old, key });
  }
  return { events: [...events.values()], jobs, receipts: [...receipts.values()], sessions };
}

export class Ledger {
  constructor(
    private readonly db: LedgerDatabase,
    private readonly publish: (revision: number) => Promise<void> | void = () => {},
  ) {}

  /** A notification failure cannot turn an acknowledged commit into a retryable write. */
  private async notify(revision: number): Promise<void> {
    try {
      await this.publish(revision);
    } catch {
      // Persisted revision remains authoritative. Views reconcile on reconnect/visibility.
    }
  }

  async migrate(loadLegacy: () => Promise<LegacyLedgerSnapshot>): Promise<boolean> {
    const already = await this.db.transact<boolean>(['meta'], 'readonly', (tx, finish) => {
      readRequest(tx, tx.objectStore('meta').get('migrationVersion'), (marker) => {
        finish(marker?.value === 1);
      });
    });
    if (already) return false;
    const input = prepareMigration(await loadLegacy());
    const revision = await this.db.transact<number | null>(MUTATION_STORES, 'readwrite', (tx, finish) => {
      const meta = tx.objectStore('meta');
      readRequest(tx, meta.get('migrationVersion'), (marker) => {
        if (marker?.value === 1) {
          finish(null);
          return;
        }
        for (const event of input.events) tx.objectStore('events').add(event);
        for (const job of input.jobs) tx.objectStore('queue').add(job);
        for (const receipt of input.receipts) tx.objectStore('receipts').add(receipt);
        for (const session of input.sessions) tx.objectStore('sessions').add(session);
        meta.put({ key: 'migrationVersion', value: 1 });
        meta.put({ key: 'revision', value: 1 });
        finish(1);
      });
    });
    if (revision === null) return false;
    await this.notify(revision);
    return true;
  }

  /** Atomically modify exactly one occurrence and its indexed dependent records. */
  async mutate(
    id: string,
    transition: (prior: Occurrence) => Occurrence | null,
  ): Promise<boolean> {
    const revision = await this.db.transact<number | null>(MUTATION_STORES, 'readwrite', (tx, finish) => {
      const events = tx.objectStore('events');
      const queue = tx.objectStore('queue');
      const receipts = tx.objectStore('receipts');
      const sessions = tx.objectStore('sessions');
      const meta = tx.objectStore('meta');
      readRequest(tx, meta.get('migrationVersion'), (marker) => {
        if (marker?.value !== 1) throw new Error('Ledger migration not committed');
        readRequest(tx, events.get(id), (event: ScrobbleEvent | undefined) => {
          scan<LedgerJob>(tx, queue.index('byEventId'), IDBKeyRange.only(id), 'next', Infinity, (jobs) => {
            scan<LedgerReceipt>(tx, receipts.index('byEventId'), IDBKeyRange.only(id), 'next', Infinity, (outcomes) => {
              scan<LedgerSession>(tx, sessions.index('byOccurrence'), IDBKeyRange.only(id), 'next', Infinity, (checkpoints) => {
                const next = transition({ event, jobs, receipts: outcomes, sessions: checkpoints });
                if (!next) {
                  finish(null);
                  return;
                }
                if (next.event && (!validEvent(next.event) || next.event.id !== id)) throw new Error('Invalid occurrence transition');
                if ([...next.jobs, ...next.receipts].some((row) => row.eventId !== id || !validBackend(row.backendId))) throw new Error('Cross-occurrence transition');
                if (next.sessions.some((row) => row.occurrenceId !== id)) throw new Error('Cross-occurrence checkpoint');
                if (next.event) events.put(next.event);
                else events.delete(id);
                for (const row of jobs) queue.delete([id, row.backendId]);
                for (const row of outcomes) receipts.delete([id, row.backendId]);
                for (const row of checkpoints) sessions.delete(row.key);
                for (const row of next.jobs) queue.add(row);
                for (const row of next.receipts) receipts.add(row);
                for (const row of next.sessions) sessions.put(row);
                readRequest(tx, meta.get('revision'), (current: Revision | undefined) => {
                  const revision = (current?.value ?? 0) + 1;
                  meta.put({ key: 'revision', value: revision });
                  finish(revision);
                });
              });
            });
          });
        });
      });
    });
    if (revision === null) return false;
    await this.notify(revision);
    return true;
  }

  /** Local deletion closes active checkpoints, preventing late capture resurrection. */
  delete(id: string): Promise<boolean> {
    return this.mutate(id, (prior) => {
      if (!prior.event) return null;
      return {
        event: undefined,
        jobs: [],
        receipts: [],
        sessions: prior.sessions.map((row) => ({ ...row, scrobbled: true })),
      };
    });
  }

  historyPage(limit = 100, before?: Cursor): Promise<ScrobbleEvent[]> {
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000) {
      return Promise.reject(new RangeError('History page size must be 1–1000'));
    }
    return this.db.transact<ScrobbleEvent[]>(['events'], 'readonly', (tx, finish) => {
      scan(tx, tx.objectStore('events').index('byCreatedAt'), before ? IDBKeyRange.upperBound(before, true) : null, 'prev', limit, finish);
    });
  }

  dueJobs(now: number, limit = 100): Promise<LedgerJob[]> {
    if (!Number.isSafeInteger(now) || now < 0 || !Number.isInteger(limit) || limit < 1 || limit > 1000) {
      return Promise.reject(new RangeError('Invalid due-job query'));
    }
    return this.db.transact<LedgerJob[]>(['queue'], 'readonly', (tx, finish) => {
      const range = IDBKeyRange.bound(['pending', 0], ['pending', now + 1], false, true);
      scan(tx, tx.objectStore('queue').index('byDue'), range, 'next', limit, finish);
    });
  }
}
