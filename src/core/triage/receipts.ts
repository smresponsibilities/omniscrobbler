import type { ScrobbleEvent } from '../../types';
import { accountIdentityFor } from '../account-identity';
import { get } from '../storage';
import { archivedReceiptRange } from '../ledger/backfill-records';
import { readRequest, scan, type LedgerDatabase } from '../ledger/database';
import type { LedgerReceipt } from '../ledger/ledger';
import { publishLedgerRevision } from '../ledger/revision';
import { validDestination, validId } from './inspector';
import { triageAuditKey } from './records';
import type {
  TriageAudit,
  TriagePage,
  TriageRequest,
  TriageResult,
  TriageRow,
  TriageTarget,
} from './triage-contract';

const PAGE = 64;

interface ArchivedReceipt {
  key: string;
  version: number;
  receipt: LedgerReceipt;
}

export interface Candidate {
  receipt: LedgerReceipt;
  archive?: string;
}

interface AuditRecord {
  key: string;
  version: 1;
  audit: TriageAudit;
}

/** This identity never leaves the engine; only its SHA-256 digest enters a target. */
export function identity(candidate: Candidate): string {
  const row = candidate.receipt;
  return JSON.stringify([
    candidate.archive ?? null,
    row.eventId,
    row.backendId,
    row.accountId ?? null,
    row.outcome,
    row.outcomeAt,
    row.attempts,
    row.claimToken ?? null,
  ]);
}

async function versionOf(candidate: Candidate): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(identity(candidate)),
  );
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function validCandidate(candidate: Candidate, eventId: string): boolean {
  const row = candidate.receipt;
  return (
    row?.eventId === eventId &&
    validDestination(row.backendId) &&
    row.outcome === 'uncertain' &&
    Number.isSafeInteger(row.outcomeAt) &&
    row.outcomeAt >= 0 &&
    Number.isSafeInteger(row.attempts) &&
    row.attempts >= 0
  );
}

/** Per-occurrence bounded cursor pages; primary then archived account generations. */
async function* candidates(database: LedgerDatabase, eventId: string): AsyncGenerator<Candidate> {
  let after: string | undefined;
  for (;;) {
    const range = IDBKeyRange.bound(
      after === undefined ? [eventId] : [eventId, after],
      [eventId, []],
      after !== undefined,
    );
    const rows = await database.transact<LedgerReceipt[]>(['receipts'], 'readonly', (tx, finish) =>
      scan(tx, tx.objectStore('receipts'), range, 'next', PAGE, finish),
    );
    for (const receipt of rows) yield { receipt };
    const last = rows.at(-1);
    if (!last || rows.length < PAGE) break;
    after = last.backendId;
  }
  const bounds = archivedReceiptRange(eventId);
  after = undefined;
  for (;;) {
    const range = IDBKeyRange.bound(after ?? bounds.lower, bounds.upper, after !== undefined, true);
    const rows = await database.transact<ArchivedReceipt[]>(['meta'], 'readonly', (tx, finish) =>
      scan(tx, tx.objectStore('meta'), range, 'next', PAGE, finish),
    );
    for (const row of rows) {
      if (row.version === 1 && row.receipt) yield { receipt: row.receipt, archive: row.key };
    }
    const last = rows.at(-1);
    if (!last || rows.length < PAGE) break;
    after = last.key;
  }
}

export async function findCandidate(
  database: LedgerDatabase,
  target: TriageTarget,
): Promise<Candidate | undefined> {
  if (!validId(target.eventId) || !validDestination(target.destinationId)) return undefined;
  if (typeof target.version !== 'string' || !/^[a-f0-9]{64}$/.test(target.version))
    return undefined;
  for await (const candidate of candidates(database, target.eventId)) {
    if (
      validCandidate(candidate, target.eventId) &&
      candidate.receipt.backendId === target.destinationId &&
      (await versionOf(candidate)) === target.version
    )
      return candidate;
  }
  return undefined;
}

export function readAudit(
  database: LedgerDatabase,
  target: TriageTarget,
): Promise<TriageAudit | undefined> {
  if (
    !validId(target.eventId) ||
    !validDestination(target.destinationId) ||
    typeof target.version !== 'string' ||
    !/^[a-f0-9]{64}$/.test(target.version)
  )
    return Promise.resolve(undefined);
  return database.transact(['meta'], 'readonly', (tx, finish) => {
    readRequest(
      tx,
      tx.objectStore('meta').get(triageAuditKey(target.eventId, target.version)),
      (row: AuditRecord | undefined) => finish(row?.version === 1 ? row.audit : undefined),
    );
  });
}

export async function accountMatches(receipt: LedgerReceipt): Promise<boolean> {
  if (!receipt.accountId) return true;
  try {
    const active = await accountIdentityFor(await get(`backends:${receipt.backendId}`));
    return active === undefined || active === receipt.accountId;
  } catch {
    return false;
  }
}

function decodeCursor(after: string | undefined): [string, string] | undefined {
  if (after === undefined) return undefined;
  if (typeof after !== 'string' || after.length > 2048) throw new Error('Invalid triage cursor');
  const value: unknown = JSON.parse(after);
  if (
    !Array.isArray(value) ||
    value.length !== 2 ||
    !validId(value[0]) ||
    typeof value[1] !== 'string' ||
    !/^[a-f0-9]{64}$/.test(value[1])
  )
    throw new Error('Invalid triage cursor');
  return [value[0], value[1]];
}

export async function listReceipts(
  database: LedgerDatabase,
  limit = 50,
  after?: string,
): Promise<TriagePage> {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100)
    throw new RangeError('Invalid triage page size');
  const resume = decodeCursor(after);
  let waiting = resume !== undefined;
  let lower = resume?.[0];
  let exclusive = false;
  const result: TriageRow[] = [];
  for (;;) {
    const range = lower === undefined ? null : IDBKeyRange.lowerBound(lower, exclusive);
    const events = await database.transact<ScrobbleEvent[]>(['events'], 'readonly', (tx, finish) =>
      scan(tx, tx.objectStore('events'), range, 'next', PAGE, finish),
    );
    for (const event of events) {
      if (!validId(event.id)) continue;
      if (waiting && event.id !== resume?.[0]) throw new Error('Stale triage cursor');
      for await (const candidate of candidates(database, event.id)) {
        if (!validCandidate(candidate, event.id)) continue;
        const version = await versionOf(candidate);
        if (waiting) {
          if (version === resume?.[1]) waiting = false;
          continue;
        }
        const target = { eventId: event.id, destinationId: candidate.receipt.backendId, version };
        if (await readAudit(database, target)) continue;
        if (result.length === limit) {
          const tail = result.at(-1)!;
          return { rows: result, next: JSON.stringify([tail.target.eventId, tail.target.version]) };
        }
        result.push({
          target,
          outcomeAt: candidate.receipt.outcomeAt,
          retryAllowed:
            candidate.archive === undefined &&
            Boolean(candidate.receipt.accountId) &&
            !candidate.receipt.claimToken?.startsWith('cs-102:'),
          reason: 'uncertain',
        });
      }
      if (waiting) throw new Error('Stale triage cursor');
    }
    const tail = events.at(-1);
    if (!tail || events.length < PAGE) break;
    lower = tail.id;
    exclusive = true;
  }
  if (waiting) throw new Error('Stale triage cursor');
  return { rows: result };
}

export function readCurrent(
  tx: IDBTransaction,
  candidate: Candidate,
  consume: (current: Candidate | undefined) => void,
): void {
  if (candidate.archive !== undefined) {
    const key = candidate.archive;
    readRequest(tx, tx.objectStore('meta').get(key), (row: ArchivedReceipt | undefined) =>
      consume(row?.version === 1 ? { receipt: row.receipt, archive: key } : undefined),
    );
  } else {
    const { eventId, backendId } = candidate.receipt;
    readRequest(
      tx,
      tx.objectStore('receipts').get([eventId, backendId]),
      (receipt: LedgerReceipt | undefined) => consume(receipt ? { receipt } : undefined),
    );
  }
}

export function advanceRevision(tx: IDBTransaction, finish: (revision: number) => void): void {
  const meta = tx.objectStore('meta');
  readRequest(tx, meta.get('revision'), (prior: { value: number } | undefined) => {
    if (!prior || !Number.isSafeInteger(prior.value)) throw new Error('Invalid ledger revision');
    const revision = prior.value + 1;
    meta.put({ key: 'revision', value: revision });
    finish(revision);
  });
}

export async function notify(revision: number): Promise<void> {
  await publishLedgerRevision(revision).catch(() => {});
}

/** A local transition is committed with its audit and revision; no HTTP in this path. */
export async function localAction(
  database: LedgerDatabase,
  candidate: Candidate,
  request: TriageRequest,
  at: number,
): Promise<TriageResult> {
  const action = request.action;
  if (action !== 'confirm' && action !== 'dismiss') return { status: 'invalid' };
  const { eventId, destinationId, version } = request.target;
  const key = triageAuditKey(eventId, version);
  const expected = identity(candidate);
  const committed = await database.transact<{ result: TriageResult; revision?: number }>(
    ['events', 'receipts', 'queue', 'meta'],
    'readwrite',
    (tx, finish) => {
      const meta = tx.objectStore('meta');
      const events = tx.objectStore('events');
      const receipts = tx.objectStore('receipts');
      const stale = () => finish({ result: { status: 'stale' } });
      readRequest(tx, meta.get('migrationVersion'), (marker) => {
        if (marker?.value !== 1) throw new Error('Ledger migration not committed');
        readRequest(tx, events.get(eventId), (event: ScrobbleEvent | undefined) => {
          if (!event) return stale();
          readCurrent(tx, candidate, (current) => {
            if (
              !current ||
              identity(current) !== expected ||
              current.receipt.outcome !== 'uncertain'
            )
              return stale();
            readRequest(tx, meta.get(key), (prior) => {
              if (prior) return stale();
              readRequest(tx, tx.objectStore('queue').get([eventId, destinationId]), (job) => {
                if (job) return stale();
                const audit: TriageAudit = {
                  action,
                  at,
                  provenance: 'explicit-user',
                  ...(action === 'confirm' ? { outcome: 'ok' as const } : {}),
                };
                const complete = () => {
                  meta.add({ key, version: 1, audit } satisfies AuditRecord);
                  advanceRevision(tx, (revision) =>
                    finish({
                      result: { status: action === 'confirm' ? 'confirmed' : 'dismissed' },
                      revision,
                    }),
                  );
                };
                if (action === 'dismiss') {
                  complete();
                  return;
                }
                const settled: LedgerReceipt = { ...current.receipt, outcome: 'ok', outcomeAt: at };
                if (current.archive !== undefined) {
                  meta.put({ key: current.archive, version: 1, receipt: settled });
                  complete();
                  return;
                }
                // Write only the selected primary receipt. Sibling evidence stays byte-for-byte.
                receipts.put(settled);
                const delivered = { ...event.delivered, [destinationId]: 'ok' as const };
                const retry = { ...event.backendRetry };
                if (retry[destinationId]) {
                  retry[destinationId] = { attempts: settled.attempts, outcomeAt: at };
                }
                readRequest(
                  tx,
                  tx.objectStore('queue').index('byEventId').count(IDBKeyRange.only(eventId)),
                  (jobs) => {
                    let allSettled = Object.values(delivered).every((value) => value === 'ok');
                    readRequest(
                      tx,
                      receipts.index('byEventId').openCursor(IDBKeyRange.only(eventId)),
                      (cursor) => {
                        if (cursor) {
                          if ((cursor.value as LedgerReceipt).outcome !== 'ok') allSettled = false;
                          cursor.continue();
                          return;
                        }
                        const status = jobs ? 'queued' : allSettled ? 'sent' : 'failed';
                        events.put({
                          ...event,
                          delivered,
                          backendRetry: retry,
                          status,
                          ...(status === 'sent' ? { lastError: undefined } : {}),
                        });
                        complete();
                      },
                    );
                  },
                );
              });
            });
          });
        });
      });
    },
  );
  if (committed.revision !== undefined) await notify(committed.revision);
  return committed.result;
}
