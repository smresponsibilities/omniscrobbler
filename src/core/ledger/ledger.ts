import { confirmationSnapshot } from '../confirmation-snapshot';
import {
  isManualHistoryRecord,
  MANUAL_HISTORY_CONNECTOR,
  manualHistoryDay,
  portableManualHistoryRecord,
} from '../manual-history-record';
import { requiresUnitReview, unitReviewSnapshot } from '../episode-review-identity';
import type { ScrobbleEvent, TrackerSession } from '../../types';
import { matchesHistory, type HistoryFilters } from '../history-filters';
import {
  canonicalMangaChapterKey,
  isLocalOnlyOccurrence,
  mangaChapterNumberKey,
  sourceMediaKey,
} from '../media-identity';
import { LedgerDatabase, readRequest, scan } from './database';
import { advanceSessionOnlyRevision, readProjectionRevision } from './projection-revision';
import { triageAuditRange, triageMetadataRange } from '../triage/records';
import {
  archivedReceiptRange,
  archivedReceiptRecord,
  BACKFILL_RECORD_RANGE,
} from './backfill-records';

import {
  CIVIL_LOOKAHEAD_MS,
  LOCAL_HISTORY_BATCH,
  localHistoryCutoff,
  localHistoryItem,
  type LocalHistoryPreview,
  type RetentionItem,
} from '../local-history-retention';

export interface LedgerJob {
  eventId: string;
  backendId: string;
  accountId?: string;
  backfill?: {
    runId: string;
    endpointFingerprint: string;
    resolved?: ScrobbleEvent['resolved'];
  };
  status: 'pending' | 'inflight';
  nextAttemptAt: number;
  attempts: number;
  claimToken?: string;
  claimedAt?: number;
  lastError?: string;
  outcomeAt?: number;
}

export interface LedgerReceipt {
  eventId: string;
  backendId: string;
  accountId?: string;
  outcome: 'ok' | 'failed' | 'uncertain';
  outcomeAt: number;
  attempts: number;
  lastError?: string;
  claimToken?: string;
  /** An ordinary, account-bound terminal attempt; absence does not mean replay is safe. */
  retrySource?: 'ordinary';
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
export type Occurrence = {
  event: ScrobbleEvent | undefined;
  jobs: LedgerJob[];
  receipts: LedgerReceipt[];
  sessions: LedgerSession[];
  archiveReceipts?: LedgerReceipt[];
};

export type HistoryDeleteResult = 'deleted' | 'changed' | 'in-flight';

export interface HistoryEditReview {
  entry: ScrobbleEvent;
  basis: string;
  hasArchivedReceipts: boolean;
}

const HISTORY_EDIT_EVIDENCE_LIMIT = 64;

function readHistoryEditReview(
  tx: IDBTransaction,
  id: string,
  finish: (review: HistoryEditReview | null) => void,
): void {
  const cap = HISTORY_EDIT_EVIDENCE_LIMIT + 1;
  readRequest(tx, tx.objectStore('events').get(id), (entry: ScrobbleEvent | undefined) => {
    if (!entry) return finish(null);
    const requests = [
      tx.objectStore('queue').index('byEventId').getAll(id, cap),
      tx.objectStore('receipts').index('byEventId').getAll(id, cap),
      tx.objectStore('meta').getAll(archivedReceiptRange(id), cap),
    ];
    // Index and primary key order are stable for this occurrence. Unrelated
    // History or playback checkpoints do not invalidate an open edit.
    readRequest(tx, requests[0]!, (jobs: LedgerJob[]) => {
      readRequest(tx, requests[1]!, (receipts: LedgerReceipt[]) => {
        readRequest(tx, requests[2]!, (archive: unknown[]) => {
          if ([jobs, receipts, archive].some((rows) => rows.length === cap)) return finish(null);
          finish({
            entry,
            basis: JSON.stringify([entry, jobs, receipts, archive]),
            hasArchivedReceipts: archive.length > 0,
          });
        });
      });
    });
  });
}

const MUTATION_STORES = ['events', 'queue', 'receipts', 'sessions', 'revisions', 'meta'] as const;
export interface HistoryClearReview {
  revision: number;
  eventCount: number;
  queueCount: number;
  receiptCount: number;
  inFlight: number;
}

function readHistoryClearReview(
  tx: IDBTransaction,
  finish: (review: HistoryClearReview) => void,
): void {
  const queue = tx.objectStore('queue');
  const active = IDBKeyRange.bound(['inflight', 0], ['inflight', Number.MAX_SAFE_INTEGER, []]);
  readProjectionRevision(tx, (revision) => {
    readRequest(tx, tx.objectStore('events').count(), (eventCount) => {
      readRequest(tx, queue.count(), (queueCount) => {
        readRequest(tx, tx.objectStore('receipts').count(), (receiptCount) => {
          readRequest(tx, queue.index('byDue').count(active), (inFlight) => {
            finish({ revision, eventCount, queueCount, receiptCount, inFlight });
          });
        });
      });
    });
  });
}

const INTERRUPTED = 'Delivery interrupted before confirmation; outcome uncertain';
const CANONICAL_PREFIX = 'manga-canonical:';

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

/** Completed, non-reread MangaDex occurrences eligible as canonical witnesses. */
function mangaCanonicalMarkers(event: ScrobbleEvent): Array<{ key: string; eventId: string }> {
  if (event.startedOnly || isLocalOnlyOccurrence(event) || event.releaseReview || cancelled(event))
    return [];
  const broad = mangaChapterNumberKey(event.state);
  if (!broad) return [];
  const canonical = canonicalMangaChapterKey(event.state);
  const markers = [
    {
      key: CANONICAL_PREFIX + 'number:' + broad + (canonical ? ':known' : ':unknown'),
      eventId: event.id,
    },
  ];
  if (canonical) markers.unshift({ key: CANONICAL_PREFIX + canonical, eventId: event.id });
  return markers;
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

/** A legacy queue may not expand against whatever account is connected after upgrade. */
export class LegacyDestinationReviewRequiredError extends Error {
  constructor() {
    super('Unfrozen legacy queue destinations require explicit migration review');
    this.name = 'LegacyDestinationReviewRequiredError';
  }
}

/** Prepare the bounded legacy snapshot outside a transaction. Contradictions fail closed. */
export function prepareMigration(input: LegacyLedgerSnapshot) {
  const events = new Map<string, ScrobbleEvent>();
  const queued = new Map<string, ScrobbleEvent>();
  const receipts = new Map<string, LedgerReceipt>();
  const jobs: LedgerJob[] = [];
  for (const raw of [...(input.history ?? []), ...(input.queue ?? [])]) {
    if (!validEvent(raw))
      throw new Error('Invalid legacy ledger event; preserve original snapshot');
    if (isManualHistoryRecord(raw)) {
      const manual = portableManualHistoryRecord(raw);
      if (!manual) throw new Error('Invalid manual History record; preserve original snapshot');
      events.set(manual.id, manual);
      continue;
    }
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
        lastError: value === 'inflight' ? INTERRUPTED : retry?.lastError,
      });
    }
  }
  for (const row of input.queue ?? []) if (!isManualHistoryRecord(row)) queued.set(row.id, row);
  for (const receipt of input.receipts ?? []) {
    if (isManualHistoryRecord(events.get(receipt.eventId))) continue;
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
      throw new LegacyDestinationReviewRequiredError();
    }
    const destinations = [...new Set(row.destinationIds)];
    const previousJobCount = jobs.length;
    for (const backendId of destinations) {
      if (!validBackend(backendId)) throw new Error('Invalid legacy destination');
      if (receipts.has(JSON.stringify([id, backendId]))) continue;
      const retry = row.backendRetry?.[backendId];
      jobs.push({
        eventId: id,
        backendId,
        status: 'pending',
        nextAttemptAt: Math.max(row.undoUntil ?? 0, retry?.nextAttemptAt ?? row.nextAttemptAt ?? 0),
        attempts: retry?.attempts ?? row.attempts,
        lastError: retry?.lastError,
        outcomeAt: retry?.outcomeAt,
      });
    }
    // A stale queue projection may survive after all delivery receipts committed.
    // Terminal receipts must determine the migrated state, never create a phantom job.
    if (jobs.length === previousJobCount) {
      event.status = destinations.every((backendId) => event.delivered[backendId] === 'ok')
        ? 'sent'
        : 'failed';
      event.nextAttemptAt = undefined;
      event.undoUntil = undefined;
      event.resolutionPending = false;
      event.lastError =
        event.status === 'sent'
          ? undefined
          : (destinations
              .map((backendId) => event.backendRetry?.[backendId]?.lastError)
              .find(Boolean) ?? event.lastError);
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
    const revision = await this.db.transact<number | null>(
      MUTATION_STORES,
      'readwrite',
      (tx, finish) => {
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
      },
    );
    if (revision === null) return false;
    await this.notify(revision);
    return true;
  }

  /** Atomically modify exactly one occurrence and its indexed dependent records. */
  async mutate(id: string, transition: (prior: Occurrence) => Occurrence | null): Promise<boolean> {
    return (await this.mutateWithRevision(id, transition)) !== null;
  }

  /** Read the exact delivery evidence and occurrence together without writing. */
  reviewHistoryEdit(id: string): Promise<HistoryEditReview | null> {
    return this.db.transact(['events', 'queue', 'receipts', 'meta'], 'readonly', (tx, finish) =>
      readHistoryEditReview(tx, id, finish),
    );
  }

  /** Read a bounded batch of visible actions without opening a transaction per button. */
  reviewHistoryEdits(ids: readonly string[]): Promise<HistoryEditReview[]> {
    if (ids.length > 100) return Promise.reject(new Error('History review page exceeds 100 rows'));
    if (!ids.length) return Promise.resolve([]);
    return this.db.transact(['events', 'queue', 'receipts', 'meta'], 'readonly', (tx, finish) => {
      const reviews: HistoryEditReview[] = [];
      let remaining = ids.length;
      for (const id of ids) {
        readHistoryEditReview(tx, id, (row) => {
          if (row) reviews.push(row);
          if (--remaining === 0) finish(reviews);
        });
      }
    });
  }

  async mutateReviewedHistory(
    id: string,
    basis: string | ((entry: ScrobbleEvent) => boolean),
    transition: (prior: Occurrence, hasArchivedReceipts: boolean) => Occurrence | null,
  ): Promise<'written' | 'changed' | 'unchanged'> {
    let changed = false;
    let archived = false;
    const revision = await this.mutateWithRevision(
      id,
      (prior) => transition(prior, archived),
      undefined,
      {
        matches: (current) =>
          typeof basis === 'string' ? current.basis === basis : basis(current.entry),
        rejected: () => {
          changed = true;
        },
        accepted: (current) => {
          archived = current.hasArchivedReceipts;
        },
      },
    );
    return changed ? 'changed' : revision === null ? 'unchanged' : 'written';
  }

  /** Optional fences are checked in the same transaction as the occurrence write. */
  async mutateWithRevision(
    id: string,
    transition: (prior: Occurrence) => Occurrence | null,
    expectedRevision?: number,
    expectedEdit?: {
      matches: (current: HistoryEditReview) => boolean;
      rejected: () => void;
      accepted: (current: HistoryEditReview) => void;
    },
  ): Promise<number | null> {
    if (
      expectedRevision !== undefined &&
      (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1)
    )
      return null;
    const revision = await this.db.transact<number | null>(
      MUTATION_STORES,
      'readwrite',
      (tx, finish) => {
        const events = tx.objectStore('events');
        const queue = tx.objectStore('queue');
        const receipts = tx.objectStore('receipts');
        const sessions = tx.objectStore('sessions');
        const meta = tx.objectStore('meta');
        readRequest(tx, meta.get('migrationVersion'), (marker) => {
          if (marker?.value !== 1) throw new Error('Ledger migration not committed');
          const readOccurrence = () =>
            readRequest(tx, events.get(id), (event: ScrobbleEvent | undefined) => {
              scan<LedgerJob>(
                tx,
                queue.index('byEventId'),
                IDBKeyRange.only(id),
                'next',
                Infinity,
                (jobs) => {
                  scan<LedgerReceipt>(
                    tx,
                    receipts.index('byEventId'),
                    IDBKeyRange.only(id),
                    'next',
                    Infinity,
                    (outcomes) => {
                      scan<LedgerSession>(
                        tx,
                        sessions.index('byOccurrence'),
                        IDBKeyRange.only(id),
                        'next',
                        Infinity,
                        (checkpoints) => {
                          const next = transition({
                            event,
                            jobs,
                            receipts: outcomes,
                            sessions: checkpoints,
                          });
                          if (!next) {
                            finish(null);
                            return;
                          }
                          if (next.event && (!validEvent(next.event) || next.event.id !== id))
                            throw new Error('Invalid occurrence transition');
                          if (isManualHistoryRecord(event) || isManualHistoryRecord(next.event)) {
                            if (
                              next.jobs.length ||
                              next.receipts.length ||
                              next.archiveReceipts?.length ||
                              next.sessions.length ||
                              (next.event &&
                                (!portableManualHistoryRecord(next.event) ||
                                  next.event.status !== 'pending' ||
                                  next.event.state.url !== '' ||
                                  next.event.startedOnly ||
                                  next.event.resolutionPending ||
                                  next.event.resolved ||
                                  next.event.undoUntil !== undefined ||
                                  next.event.nextAttemptAt !== undefined ||
                                  next.event.destinationIds?.length ||
                                  Object.keys(next.event.delivered).length))
                            )
                              throw new Error('Manual History is local only');
                          }
                          if (
                            [...next.jobs, ...next.receipts].some(
                              (row) => row.eventId !== id || !validBackend(row.backendId),
                            )
                          )
                            throw new Error('Cross-occurrence transition');
                          if (next.sessions.some((row) => row.occurrenceId !== id))
                            throw new Error('Cross-occurrence checkpoint');
                          if (next.event) events.put(next.event);
                          else {
                            events.delete(id);
                            meta.delete(archivedReceiptRange(id));
                            meta.delete(triageAuditRange(id));
                          }
                          for (const receipt of next.archiveReceipts ?? [])
                            meta.add(archivedReceiptRecord(receipt));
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
                        },
                      );
                    },
                  );
                },
              );
            });
          const readAfterEditReview = () => {
            if (!expectedEdit) return readOccurrence();
            readHistoryEditReview(tx, id, (current) => {
              if (!current || !expectedEdit.matches(current)) {
                expectedEdit.rejected();
                return finish(null);
              }
              expectedEdit.accepted(current);
              readOccurrence();
            });
          };
          if (expectedRevision === undefined) readAfterEditReview();
          else
            readRequest(tx, meta.get('revision'), (current: Revision | undefined) => {
              if (current?.value !== expectedRevision) finish(null);
              else readAfterEditReview();
            });
        });
      },
    );
    if (revision !== null) await this.notify(revision);
    return revision;
  }

  /** A popup decision owns the displayed pending occurrence, never a later review or delivery. */
  async mutatePendingReview(
    id: string,
    displayed: string,
    transition: (prior: Occurrence & { event: ScrobbleEvent }) => Occurrence | null,
  ): Promise<boolean> {
    const review = await this.reviewHistoryEdit(id);
    if (!review || confirmationSnapshot(review.entry) !== displayed) return false;
    const result = await this.mutateReviewedHistory(id, review.basis, (prior, archived) => {
      const event = prior.event;
      return event &&
        event.status === 'needs-confirmation' &&
        confirmationSnapshot(event) === displayed &&
        !event.startedOnly &&
        !isManualHistoryRecord(event) &&
        !event.localReread &&
        !event.alternateRelease &&
        !prior.jobs.length &&
        !prior.receipts.length &&
        !archived &&
        !Object.values(event.delivered).some(Boolean)
        ? transition({ ...prior, event })
        : null;
    });
    return result === 'written';
  }

  /** Resolve only the local release ambiguity. Neither choice schedules a delivery or a resolver. */
  reviewMangaRelease(
    id: string,
    displayed: string,
    decision: 'keep-local' | 'review-match',
  ): Promise<boolean> {
    if (decision !== 'keep-local' && decision !== 'review-match') return Promise.resolve(false);
    return this.mutatePendingReview(id, displayed, (prior) => {
      const row = prior.event;
      if (
        (row.releaseReview !== 'unreviewed' &&
          !(row.releaseReview === 'review-match' && decision === 'keep-local')) ||
        !mangaChapterNumberKey(row.state)
      )
        return null;
      const event = { ...row, resolutionPending: false };
      // A title match allows explicit confirmation, not use as chapter identity evidence.
      event.releaseReview = decision === 'keep-local' ? 'kept-local' : 'review-match';
      if (decision === 'keep-local') event.status = 'pending';
      return { ...prior, event };
    });
  }

  /** Never enqueue an absent, cancelled or already-delivered occurrence. */
  enqueue(
    event: ScrobbleEvent,
    now: number,
    options: {
      requireConfirmation?: boolean;
      requirePending?: boolean;
      forbidUnitReview?: boolean;
      confirmationSnapshot?: string;
      accountIds?: Readonly<Record<string, string>>;
      unitReview?: Pick<
        ScrobbleEvent['state'],
        'season' | 'episode' | 'url' | 'kind' | 'rawTitle'
      > & {
        reason: string;
        snapshot?: string;
        reviewTitle?: string;
        corrected?: boolean;
      };
    } = {},
  ): Promise<boolean> {
    if (isManualHistoryRecord(event)) return Promise.resolve(false);
    if (
      !validEvent(event) ||
      !Number.isSafeInteger(now) ||
      now < 0 ||
      !event.destinationIds?.length ||
      event.destinationIds.some((id) => !validBackend(id))
    ) {
      return Promise.reject(new Error('Invalid frozen destination intent'));
    }
    const accountIds = { ...options.accountIds };
    if (Object.values(accountIds).some((id) => typeof id !== 'string' || !id.trim()))
      return Promise.reject(new Error('Invalid destination account identity'));
    return this.mutate(event.id, (prior) => {
      if (
        !prior.event ||
        prior.event.startedOnly ||
        isLocalOnlyOccurrence(prior.event) ||
        cancelled(prior.event) ||
        prior.event.status === 'sent' ||
        prior.jobs.length ||
        prior.receipts.some((receipt) => receipt.outcome !== 'failed') ||
        Object.values(prior.event.delivered).some(
          (value) => value === 'inflight' || value === 'ok' || value === 'uncertain',
        )
      )
        return null;
      if (
        (options.requireConfirmation && prior.event.status !== 'needs-confirmation') ||
        (options.confirmationSnapshot !== undefined &&
          confirmationSnapshot(prior.event) !== options.confirmationSnapshot) ||
        (options.forbidUnitReview && requiresUnitReview(prior.event.lastError)) ||
        (options.requirePending &&
          (prior.event.status !== 'pending' || !prior.event.resolutionPending))
      )
        return null;
      const review = options.unitReview;
      if (
        review &&
        ((review.snapshot !== undefined &&
          (unitReviewSnapshot(prior.event) !== review.snapshot || prior.receipts.length > 0)) ||
          prior.event.lastError !== review.reason ||
          prior.event.state.season !== review.season ||
          prior.event.state.episode !== review.episode ||
          prior.event.state.url !== review.url ||
          prior.event.state.kind !== review.kind ||
          prior.event.state.rawTitle !== review.rawTitle ||
          prior.event.reviewTitle !== review.reviewTitle ||
          prior.event.corrected !== review.corrected)
      )
        return null;
      if (prior.event.status !== 'pending' && prior.event.status !== 'needs-confirmation')
        return null;
      const next: ScrobbleEvent = {
        ...prior.event,
        resolved: event.resolved,
        status: 'queued',
        resolutionPending: false,
        lastError: prior.event.status === 'needs-confirmation' ? undefined : prior.event.lastError,
        destinationIds: [...new Set(event.destinationIds)],
        ...(event.destinationUnits ? { destinationUnits: event.destinationUnits } : {}),
        undoUntil: event.undoUntil,
        nextAttemptAt: Math.max(now, event.undoUntil ?? 0),
      };
      return {
        ...prior,
        event: next,
        jobs: next.destinationIds!.map((backendId) => ({
          eventId: event.id,
          backendId,
          ...(accountIds[backendId] ? { accountId: accountIds[backendId] } : {}),
          status: 'pending',
          nextAttemptAt: next.nextAttemptAt!,
          attempts: 0,
        })),
      };
    });
  }

  /** Token is generated by the caller outside IDB; no remote dispatch before this resolves. */
  claim(
    id: string,
    backendId: string,
    token: string,
    now: number,
    force = false,
    expectedAccountId?: string,
  ): Promise<boolean> {
    if (!validBackend(backendId) || !token || !Number.isSafeInteger(now) || now < 0) {
      return Promise.reject(new Error('Invalid delivery claim'));
    }
    return this.mutate(id, (prior) => {
      const job = prior.jobs.find((row) => row.backendId === backendId);
      if (
        !prior.event ||
        isManualHistoryRecord(prior.event) ||
        cancelled(prior.event) ||
        prior.event.status !== 'queued' ||
        !job ||
        job.status !== 'pending' ||
        job.accountId !== expectedAccountId ||
        (job.nextAttemptAt > now &&
          !(force && job.attempts === 0 && job.nextAttemptAt <= (prior.event.undoUntil ?? 0))) ||
        prior.receipts.some(
          (row) =>
            row.backendId === backendId &&
            (!job.backfill ||
              !row.accountId ||
              row.accountId === job.accountId ||
              row.outcome === 'uncertain'),
        )
      )
        return null;
      const nextJob: LedgerJob = {
        ...job,
        status: 'inflight',
        attempts: job.attempts + 1,
        claimToken: token,
        claimedAt: now,
      };
      return {
        ...prior,
        jobs: prior.jobs.map((row) => {
          if (row.backendId === backendId) return nextJob;
          if (
            force &&
            row.status === 'pending' &&
            row.attempts === 0 &&
            row.nextAttemptAt <= (prior.event?.undoUntil ?? 0)
          )
            return { ...row, nextAttemptAt: now };
          return row;
        }),
        event: {
          ...prior.event,
          undoUntil: undefined,
          delivered: { ...prior.event.delivered, [backendId]: 'inflight' },
        },
      };
    });
  }

  /** Compare the exact claim token; late results after delete/reclaim are no-ops. */
  settle(
    id: string,
    backendId: string,
    token: string,
    result:
      | { outcome: 'ok' | 'failed' | 'uncertain'; outcomeAt: number; lastError?: string }
      | {
          outcome: 'retry';
          outcomeAt: number;
          nextAttemptAt: number;
          lastError?: string;
          restoreAttempt?: boolean;
        },
  ): Promise<boolean> {
    if (
      !validBackend(backendId) ||
      !token ||
      !Number.isSafeInteger(result.outcomeAt) ||
      result.outcomeAt < 0 ||
      (result.outcome === 'retry' &&
        (!Number.isSafeInteger(result.nextAttemptAt) || result.nextAttemptAt < result.outcomeAt))
    ) {
      return Promise.reject(new Error('Invalid delivery outcome'));
    }
    return this.mutate(id, (prior) => {
      const job = prior.jobs.find((row) => row.backendId === backendId);
      if (!prior.event || !job || job.status !== 'inflight' || job.claimToken !== token)
        return null;
      const jobs = prior.jobs.filter((row) => row.backendId !== backendId);
      const archiveReceipts =
        job.backfill && result.outcome !== 'retry'
          ? prior.receipts.filter(
              (row) => row.backendId === backendId && row.accountId !== job.accountId,
            )
          : [];
      const receipts = prior.receipts.filter((row) => !archiveReceipts.includes(row));
      const delivered = { ...prior.event.delivered };
      const backendRetry = { ...prior.event.backendRetry };
      if (result.outcome === 'retry') {
        jobs.push({
          eventId: id,
          backendId,
          ...(job.accountId ? { accountId: job.accountId } : {}),
          ...(job.backfill ? { backfill: job.backfill } : {}),
          status: 'pending',
          attempts: Math.max(0, job.attempts - (result.restoreAttempt ? 1 : 0)),
          nextAttemptAt: result.nextAttemptAt,
          lastError: result.lastError,
          outcomeAt: result.outcomeAt,
        });
        delete delivered[backendId];
        backendRetry[backendId] = {
          attempts: Math.max(0, job.attempts - (result.restoreAttempt ? 1 : 0)),
          outcomeAt: result.outcomeAt,
          nextAttemptAt: result.nextAttemptAt,
          lastError: result.lastError,
        };
      } else {
        receipts.push({
          eventId: id,
          backendId,
          ...(job.accountId ? { accountId: job.accountId } : {}),
          outcome: result.outcome,
          outcomeAt: result.outcomeAt,
          attempts: job.attempts,
          lastError: result.lastError,
          claimToken: token,
          ...(result.outcome === 'failed' &&
          job.accountId &&
          !job.backfill &&
          !token.startsWith('cs-102:')
            ? { retrySource: 'ordinary' as const }
            : {}),
        });
        delivered[backendId] = result.outcome;
        backendRetry[backendId] = {
          attempts: job.attempts,
          outcomeAt: result.outcomeAt,
          lastError: result.lastError,
        };
      }
      const status = jobs.length
        ? 'queued'
        : receipts.every((row) => row.outcome === 'ok')
          ? 'sent'
          : 'failed';
      return {
        ...prior,
        jobs,
        receipts,
        archiveReceipts,
        event: {
          ...prior.event,
          status,
          delivered,
          backendRetry,
          attempts: Math.max(0, ...Object.values(backendRetry).map((row) => row.attempts)),
          undoUntil: undefined,
          nextAttemptAt: jobs.length
            ? Math.min(...jobs.map((row) => row.nextAttemptAt))
            : undefined,
          lastError: result.lastError,
        },
      };
    });
  }

  /** Only the exclusive drain owner may declare an abandoned claim uncertain. */
  recoverAbandonedClaim(
    id: string,
    backendId: string,
    token: string,
    now: number,
  ): Promise<boolean> {
    return this.settle(id, backendId, token, {
      outcome: 'uncertain',
      outcomeAt: now,
      lastError: INTERRUPTED,
    });
  }

  async cancel(id: string, displayedBasis?: string): Promise<boolean> {
    const basis = displayedBasis ?? (await this.reviewHistoryEdit(id))?.basis;
    if (!basis) return false;
    const result = await this.mutateReviewedHistory(id, basis, (prior, archived) => {
      if (
        !prior.event ||
        isLocalOnlyOccurrence(prior.event) ||
        cancelled(prior.event) ||
        !['pending', 'queued'].includes(prior.event.status) ||
        (prior.event.status === 'queued' && !prior.jobs.length) ||
        prior.jobs.some((row) => row.status === 'inflight') ||
        prior.receipts.some((row) => row.outcome === 'ok' || row.outcome === 'uncertain') ||
        Object.values(prior.event.delivered).some(
          (status) => status === 'ok' || status === 'uncertain' || status === 'inflight',
        ) ||
        archived
      )
        return null;
      return {
        ...prior,
        jobs: [],
        event: {
          ...prior.event,
          status: 'failed',
          resolutionPending: false,
          lastError: 'Cancelled by user',
          undoUntil: undefined,
          nextAttemptAt: undefined,
        },
        sessions: prior.sessions.map((row) => ({ ...row, scrobbled: true, cancelled: true })),
      };
    });
    return result === 'written';
  }

  /** Atomically checkpoint a newly consumed occurrence. Caller computes IDs before opening IDB. */
  async capture(
    event: ScrobbleEvent,
    session: LedgerSession,
    expected: { lastSeenAt: number; occurrenceId?: string } | null,
  ): Promise<boolean> {
    if (
      !validEvent(event) ||
      event.status !== 'pending' ||
      !event.resolutionPending ||
      session.occurrenceId !== event.id ||
      !session.scrobbled
    ) {
      throw new Error('Invalid capture transition');
    }
    const revision = await this.db.transact<number | null>(
      ['events', 'sessions', 'meta'],
      'readwrite',
      (tx, finish) => {
        const sessions = tx.objectStore('sessions');
        const events = tx.objectStore('events');
        const meta = tx.objectStore('meta');
        readRequest(tx, meta.get('migrationVersion'), (marker) => {
          if (marker?.value !== 1) throw new Error('Ledger migration not committed');
          readRequest(tx, sessions.get(session.key), (prior: LedgerSession | undefined) => {
            if (
              expected
                ? !prior ||
                  prior.lastSeenAt !== expected.lastSeenAt ||
                  prior.occurrenceId !== expected.occurrenceId
                : prior !== undefined
            ) {
              finish(null);
              return;
            }
            if (
              prior &&
              (prior.lastSeenAt > session.lastSeenAt ||
                (prior.scrobbled && prior.occurrenceId === event.id))
            ) {
              finish(null);
              return;
            }
            readRequest(tx, events.get(event.id), (existing) => {
              if (existing) {
                finish(null);
                return;
              }
              events.add(event);
              sessions.put(session);
              readRequest(tx, meta.get('revision'), (current: Revision | undefined) => {
                const revision = (current?.value ?? 0) + 1;
                meta.put({ key: 'revision', value: revision });
                finish(revision);
              });
            });
          });
        });
      },
    );
    if (revision === null) return false;
    await this.notify(revision);
    return true;
  }

  /**
   * Build missing canonical MangaDex markers from existing completed history.
   * Idempotent; preserves valid markers and repairs stale pointers without editing rows or jobs.
   */
  async backfillMangaMarkers(): Promise<number> {
    let added = 0;
    const revision = await this.db.transact<number | null>(
      ['events', 'meta'],
      'readwrite',
      (tx, finish) => {
        const events = tx.objectStore('events');
        const meta = tx.objectStore('meta');
        readRequest(tx, meta.get('migrationVersion'), (marker) => {
          if (marker?.value !== 1) throw new Error('Ledger migration not committed');
          scan<ScrobbleEvent>(tx, events.index('byCreatedAt'), null, 'next', Infinity, (rows) => {
            const written = new Set<string>();
            const eligible = new Map(rows.map((event) => [event.id, mangaCanonicalMarkers(event)]));
            const candidates = [...eligible.values()].flat();
            let index = 0;
            const next = () => {
              const marker = candidates[index++];
              if (!marker) {
                if (!added) {
                  finish(null);
                  return;
                }
                readRequest(tx, meta.get('revision'), (current: Revision | undefined) => {
                  const revision = (current?.value ?? 0) + 1;
                  meta.put({ key: 'revision', value: revision });
                  finish(revision);
                });
                return;
              }
              readRequest(
                tx,
                meta.get(marker.key),
                (existing: { eventId?: string } | undefined) => {
                  const valid =
                    existing?.eventId &&
                    eligible
                      .get(existing.eventId)
                      ?.some((candidate) => candidate.key === marker.key);
                  if (!valid || written.has(marker.key)) {
                    meta.put(marker);
                    written.add(marker.key);
                    added++;
                  }
                  next();
                },
              );
            };
            next();
          });
        });
      },
    );
    if (revision === null) return 0;
    await this.notify(revision);
    return added;
  }

  /** Internal deletion closes active checkpoints, preventing late capture resurrection. */
  delete(id: string): Promise<boolean> {
    return this.mutate(id, (prior) =>
      prior.event ? this.closeOccurrenceForDeletion(prior) : null,
    );
  }

  /** A History action applies only to the persisted row the user saw and never to a live claim. */
  async deleteReviewed(entry: ScrobbleEvent): Promise<HistoryDeleteResult> {
    const reviewed = JSON.stringify(entry);
    let blocked: Exclude<HistoryDeleteResult, 'deleted'> = 'changed';
    const deleted = await this.mutate(entry.id, (prior) => {
      if (prior.jobs.some((job) => job.status === 'inflight')) {
        blocked = 'in-flight';
        return null;
      }
      // History reads the raw persisted event, not a reconstructed delivery projection.
      // Compare inside the same transaction that would delete the row and its evidence.
      if (!prior.event || JSON.stringify(prior.event) !== reviewed) return null;
      return this.closeOccurrenceForDeletion(prior);
    });
    return deleted ? 'deleted' : blocked;
  }

  private closeOccurrenceForDeletion(prior: Occurrence): Occurrence {
    return {
      event: undefined,
      jobs: [],
      receipts: [],
      sessions: prior.sessions.map((row) => ({ ...row, scrobbled: true })),
    };
  }

  /** The file preview counts only the exact IDs it will later try to merge. */
  reviewImportPresence(ids: readonly string[]): Promise<ReadonlySet<string>> {
    return this.db.transact(['events', 'meta'], 'readonly', (tx, finish) => {
      const present = new Set<string>();
      const events = tx.objectStore('events');
      let index = 0;
      const next = () => {
        const id = ids[index++];
        if (id === undefined) {
          finish(present);
          return;
        }
        readRequest(tx, events.getKey(id), (key) => {
          if (key !== undefined) present.add(id);
          next();
        });
      };
      readRequest(tx, tx.objectStore('meta').get('migrationVersion'), (marker) => {
        if (marker?.value !== 1) throw new Error('Ledger migration not committed');
        next();
      });
    });
  }

  /** Import already-sanitized portable rows, never runnable jobs or volatile state. */
  async importHistory(
    records: readonly ScrobbleEvent[],
    reviewedPresence?: ReadonlySet<string>,
  ): Promise<number> {
    const prepared = prepareMigration({ history: [...records] });
    const result = await this.db.transact<{ added: number; revision: number } | null>(
      MUTATION_STORES,
      'readwrite',
      (tx, finish) => {
        const events = tx.objectStore('events');
        const receipts = tx.objectStore('receipts');
        const meta = tx.objectStore('meta');
        const outcomes = new Map<string, LedgerReceipt[]>();
        for (const receipt of prepared.receipts) {
          const rows = outcomes.get(receipt.eventId) ?? [];
          rows.push(receipt);
          outcomes.set(receipt.eventId, rows);
        }
        let added = 0;
        let index = 0;
        const next = () => {
          const row = prepared.events[index++];
          if (!row) {
            if (!added) {
              finish(null);
              return;
            }
            readRequest(tx, meta.get('revision'), (current: Revision | undefined) => {
              const revision = (current?.value ?? 0) + 1;
              meta.put({ key: 'revision', value: revision });
              finish({ added, revision });
            });
            return;
          }
          readRequest(tx, events.get(row.id), (existing) => {
            if (reviewedPresence && Boolean(existing) !== reviewedPresence.has(row.id)) {
              throw new Error('History changed since the file preview. Nothing was restored.');
            }
            if (!existing) {
              const {
                destinationIds: _targets,
                expandDestinations: _expand,
                undoUntil: _undo,
                nextAttemptAt: _due,
                resolutionPending: _pending,
                ...portable
              } = row;
              const stored: ScrobbleEvent = {
                ...portable,
                ...(isManualHistoryRecord(row) ? { resolutionPending: false } : {}),
                status:
                  row.status === 'queued' || row.status === 'needs-confirmation'
                    ? 'pending'
                    : row.status,
              };
              events.add(stored);
              for (const receipt of outcomes.get(row.id) ?? []) receipts.add(receipt);
              const markers = mangaCanonicalMarkers(stored);
              let markerIndex = 0;
              const writeMarkers = () => {
                const marker = markers[markerIndex++];
                if (!marker) {
                  added++;
                  next();
                  return;
                }
                readRequest(tx, meta.get(marker.key), (existing) => {
                  if (!existing) meta.put(marker);
                  writeMarkers();
                });
              };
              writeMarkers();
              return;
            }
            next();
          });
        };
        readRequest(tx, meta.get('migrationVersion'), (marker) => {
          if (marker?.value !== 1) throw new Error('Ledger migration not committed');
          next();
        });
      },
    );
    if (!result) return 0;
    await this.notify(result.revision);
    return result.added;
  }

  getEvent(id: string): Promise<ScrobbleEvent | undefined> {
    return this.db.transact(['events'], 'readonly', (tx, finish) => {
      readRequest(tx, tx.objectStore('events').get(id), finish);
    });
  }

  /** Status index avoids reading all history when resuming pending work. */
  eventsByStatus(
    status: ScrobbleEvent['status'],
    limit = 100,
    after?: Cursor,
  ): Promise<ScrobbleEvent[]> {
    const lower: IDBValidKey = after ? [status, ...after] : [status, 0];
    const range = IDBKeyRange.bound(lower, [status, Number.MAX_SAFE_INTEGER, []], Boolean(after));
    return this.db.transact(['events'], 'readonly', (tx, finish) => {
      scan(tx, tx.objectStore('events').index('byStatus'), range, 'next', limit, finish);
    });
  }

  jobPage(
    status: LedgerJob['status'],
    until: number,
    limit = 100,
    after?: LedgerJob,
  ): Promise<LedgerJob[]> {
    const lower: IDBValidKey = after
      ? [status, after.nextAttemptAt, after.eventId, after.backendId]
      : [status, 0];
    const range = IDBKeyRange.bound(lower, [status, until, []], Boolean(after));
    return this.db.transact(['queue'], 'readonly', (tx, finish) => {
      scan(tx, tx.objectStore('queue').index('byDue'), range, 'next', limit, finish);
    });
  }

  sessionSnapshot(): Promise<Record<string, TrackerSession>> {
    return this.db.transact(['sessions'], 'readonly', (tx, finish) => {
      scan<LedgerSession>(tx, tx.objectStore('sessions'), null, 'next', Infinity, (rows) => {
        finish(Object.fromEntries(rows.map(({ key, ...row }) => [key, row])));
      });
    });
  }

  /** Capture, local resume checkpoint and session transition share one commit. */
  async changeSessions(
    transition: (current: Record<string, TrackerSession>) => {
      sessions: Record<string, TrackerSession>;
      event?: ScrobbleEvent;
      checkpoint?: ScrobbleEvent;
    } | null,
  ): Promise<boolean> {
    const revision = await this.db.transact<number | null>(
      ['events', 'sessions', 'meta'],
      'readwrite',
      (tx, finish) => {
        const sessions = tx.objectStore('sessions');
        const events = tx.objectStore('events');
        const meta = tx.objectStore('meta');
        readRequest(tx, meta.get('migrationVersion'), (marker) => {
          if (marker?.value !== 1) throw new Error('Ledger migration not committed');
          scan<LedgerSession>(tx, sessions, null, 'next', Infinity, (rows) => {
            const current = Object.fromEntries(rows.map(({ key, ...row }) => [key, row]));
            const next = transition(current);
            if (!next) {
              finish(null);
              return;
            }
            const commit = (historyChanged: boolean) => {
              for (const row of rows)
                if (!Object.hasOwn(next.sessions, row.key)) sessions.delete(row.key);
              for (const [key, row] of Object.entries(next.sessions)) {
                if (JSON.stringify(current[key]) !== JSON.stringify(row))
                  sessions.put({ ...row, key });
              }
              readRequest(tx, meta.get('revision'), (prior: Revision | undefined) => {
                const previous = prior?.value ?? 0;
                if (!historyChanged) {
                  advanceSessionOnlyRevision(tx, previous, finish);
                  return;
                }
                const revision = previous + 1;
                meta.put({ key: 'revision', value: revision });
                finish(revision);
              });
            };
            if (!next.event) {
              const checkpoint = next.checkpoint;
              if (!checkpoint) {
                commit(false);
                return;
              }
              readRequest(tx, events.get(checkpoint.id), (existing: ScrobbleEvent | undefined) => {
                if (
                  existing?.startedOnly &&
                  existing.status === 'pending' &&
                  !existing.resolutionPending &&
                  checkpoint.state.capturedAt >= existing.state.capturedAt &&
                  (checkpoint.state.paused !== existing.state.paused ||
                    checkpoint.state.capturedAt - existing.state.capturedAt >= 15_000)
                ) {
                  events.put({ ...existing, state: checkpoint.state });
                  commit(true);
                } else commit(false);
              });
              return;
            }
            const event = next.event;
            if (
              !validEvent(event) ||
              event.status !== 'pending' ||
              (event.startedOnly || event.localReread
                ? event.resolutionPending
                : !event.resolutionPending)
            ) {
              throw new Error('Invalid capture');
            }
            readRequest(tx, events.get(event.id), (existing: ScrobbleEvent | undefined) => {
              if (
                existing &&
                (event.startedOnly ||
                  !existing.startedOnly ||
                  existing.status !== 'pending' ||
                  existing.resolutionPending ||
                  Object.keys(existing.delivered).length !== 0)
              ) {
                finish(null);
                return;
              }
              const save = (row: ScrobbleEvent) => {
                if (existing) {
                  events.put({
                    ...row,
                    createdAt: existing.createdAt,
                    startedOnly: false,
                    ...(existing.reviewTitle ? { reviewTitle: existing.reviewTitle } : {}),
                  });
                } else events.add(row);
                commit(true);
              };
              const broad =
                event.startedOnly || event.localReread
                  ? undefined
                  : mangaChapterNumberKey(event.state);
              if (!broad) {
                save(event);
                return;
              }
              const canonical = canonicalMangaChapterKey(event.state);
              const broadKey = CANONICAL_PREFIX + 'number:' + broad;
              const exactKey = canonical ? CANONICAL_PREFIX + canonical : undefined;
              const differentRelease = (prior: ScrobbleEvent | undefined) =>
                !!prior && sourceMediaKey(prior.state) !== sourceMediaKey(event.state);
              const remember = (row: ScrobbleEvent) => {
                // Keep an unknown-volume witness independently of the latest known-volume row.
                meta.put({
                  key: broadKey + (canonical ? ':known' : ':unknown'),
                  eventId: event.id,
                });
                if (exactKey) meta.put({ key: exactKey, eventId: event.id });
                save(row);
              };
              const compare = (key: string, callback: (prior?: ScrobbleEvent) => void) => {
                readRequest(tx, meta.get(key), (record: { eventId?: string } | undefined) => {
                  if (record?.eventId)
                    readRequest(
                      tx,
                      events.get(record.eventId),
                      (prior: ScrobbleEvent | undefined) =>
                        callback(
                          prior && mangaCanonicalMarkers(prior).some((marker) => marker.key === key)
                            ? prior
                            : undefined,
                        ),
                    );
                  else callback();
                });
              };
              const review = () =>
                save({
                  ...event,
                  status: 'needs-confirmation',
                  resolutionPending: false,
                  releaseReview: 'unreviewed',
                });
              const checkBroad = () => {
                compare(broadKey + ':unknown', (prior) => {
                  if (differentRelease(prior)) {
                    review();
                    return;
                  }
                  if (canonical) {
                    remember(event);
                    return;
                  }
                  compare(broadKey + ':known', (known) => {
                    if (differentRelease(known)) review();
                    else remember(event);
                  });
                });
              };
              if (!exactKey) {
                checkBroad();
                return;
              }
              compare(exactKey, (prior) => {
                if (differentRelease(prior) && canonicalMangaChapterKey(prior!.state) === canonical)
                  save({ ...event, alternateRelease: true, resolutionPending: false });
                else checkBroad();
              });
            });
          });
        });
      },
    );
    if (revision === null) return false;
    await this.notify(revision);
    return true;
  }

  /** Read one exact removal scope, not the currently visible page or filters. */
  previewHistoryClear(): Promise<HistoryClearReview> {
    return this.db.transact(
      ['events', 'queue', 'receipts', 'meta'],
      'readonly',
      readHistoryClearReview,
    );
  }

  /** Revision of persisted History/delivery projections, excluding session-only checkpoints. */
  historyProjectionRevision(): Promise<number> {
    return this.db.transact(['meta'], 'readonly', readProjectionRevision);
  }

  /** User-confirmed action: never clear unseen changes or erase an in-progress delivery claim. */
  clearReviewedHistory(review: HistoryClearReview): Promise<boolean> {
    if (!review || review.eventCount < 1 || review.inFlight !== 0) return Promise.resolve(false);
    return this.clearHistoryRecords(review);
  }

  /** Internal total clear, retaining closed active checkpoints. User actions require review. */
  async clear(): Promise<void> {
    await this.clearHistoryRecords();
  }

  private async clearHistoryRecords(review?: HistoryClearReview): Promise<boolean> {
    const revision = await this.db.transact<number | null>(
      MUTATION_STORES,
      'readwrite',
      (tx, finish) => {
        const events = tx.objectStore('events');
        const sessions = tx.objectStore('sessions');
        const meta = tx.objectStore('meta');
        const remove = () =>
          scan<LedgerSession>(tx, sessions, null, 'next', Infinity, (rows) => {
            let index = 0;
            const next = () => {
              const row = rows[index++];
              if (!row) {
                events.clear();
                tx.objectStore('queue').clear();
                tx.objectStore('receipts').clear();
                tx.objectStore('revisions').clear();
                meta.delete(BACKFILL_RECORD_RANGE());
                meta.delete(triageMetadataRange());
                meta.delete(IDBKeyRange.bound(CANONICAL_PREFIX, 'manga-canonical;', false, true));
                readRequest(tx, meta.get('revision'), (prior: Revision | undefined) => {
                  const revision = (prior?.value ?? 0) + 1;
                  meta.put({ key: 'revision', value: revision });
                  finish(revision);
                });
                return;
              }
              if (!row.occurrenceId || row.scrobbled) {
                next();
                return;
              }
              readRequest(tx, events.get(row.occurrenceId), (event) => {
                if (event) sessions.put({ ...row, scrobbled: true });
                next();
              });
            };
            next();
          });
        if (!review) remove();
        else
          readHistoryClearReview(tx, (current) => {
            if (
              current.revision !== review.revision ||
              current.eventCount !== review.eventCount ||
              current.queueCount !== review.queueCount ||
              current.receiptCount !== review.receiptCount ||
              current.inFlight !== 0
            )
              finish(null);
            else remove();
          });
      },
    );
    if (revision === null) return false;
    await this.notify(revision);
    return true;
  }

  /** Read the latest terminal outcomes and active retry errors by destination, not all history. */
  accountEvidence(backendId: string): Promise<ScrobbleEvent[]> {
    return this.db.transact(['events', 'receipts', 'queue'], 'readonly', (tx, finish) => {
      const receipts = tx.objectStore('receipts');
      const jobs = tx.objectStore('queue');
      const ids = new Set<string>();
      const outcomes = ['ok', 'failed', 'uncertain'] as const;
      let index = 0;
      const next = () => {
        const outcome = outcomes[index++];
        if (outcome) {
          scan<LedgerReceipt>(
            tx,
            receipts.index('byBackendResult'),
            IDBKeyRange.bound(
              [backendId, outcome, 0],
              [backendId, outcome, Number.MAX_SAFE_INTEGER, []],
            ),
            'prev',
            1,
            (rows) => {
              if (rows[0]) ids.add(rows[0].eventId);
              next();
            },
          );
          return;
        }
        scan<LedgerJob>(
          tx,
          jobs.index('byBackendOutcome'),
          IDBKeyRange.bound([backendId, 0], [backendId, Number.MAX_SAFE_INTEGER, []]),
          'prev',
          1,
          (rows) => {
            if (rows[0]) ids.add(rows[0].eventId);
            const found: ScrobbleEvent[] = [];
            const pending = [...ids];
            const read = () => {
              const id = pending.pop();
              if (!id) {
                finish(found);
                return;
              }
              readRequest(
                tx,
                tx.objectStore('events').get(id),
                (row: ScrobbleEvent | undefined) => {
                  if (row) found.push(row);
                  read();
                },
              );
            };
            read();
          },
        );
      };
      next();
    });
  }

  /** A consistent, read-only list of at most one explicit batch, oldest first. */
  async previewLocalHistoryRetention(day: string): Promise<LocalHistoryPreview> {
    const cutoff = localHistoryCutoff(day);
    return this.db.transact(MUTATION_STORES, 'readonly', (tx, finish) => {
      const events = tx.objectStore('events');
      readRequest(tx, events.count(), (total) => {
        const items: RetentionItem[] = [];
        const req = events
          .index('byStatus')
          .openCursor(
            IDBKeyRange.bound(
              ['pending', 0],
              ['pending', cutoff + CIVIL_LOOKAHEAD_MS],
              false,
              true,
            ),
          );
        const close = (more: boolean) => {
          const encoder = new TextEncoder();
          const bytes = items.reduce((sum, item) => sum + encoder.encode(item.snapshot).length, 0);
          finish({ day, items, total, bytes, more });
        };
        readRequest(tx, req, (cursor: IDBCursorWithValue | null) => {
          if (!cursor) return close(false);
          const item = localHistoryItem(cursor.value as ScrobbleEvent, day, cutoff);
          if (!item) return cursor.continue();
          this.hasRetentionDependencies(tx, item.id, (protectedRow) => {
            if (!protectedRow) {
              if (items.length === LOCAL_HISTORY_BATCH) return close(true);
              items.push(item);
            }
            cursor.continue();
          });
        });
      });
    });
  }

  /** Remove exactly the reviewed records, or none if one changed or acquired delivery evidence. */
  async commitLocalHistoryRetention(preview: LocalHistoryPreview): Promise<number | null> {
    const { day } = preview;
    const cutoff = localHistoryCutoff(day);
    // Take a private copy before awaiting the IDB connection.
    const items = preview.items.map(({ id, snapshot }) => ({ id, snapshot }));
    if (
      !items.length ||
      items.length > LOCAL_HISTORY_BATCH ||
      items.some(
        ({ id, snapshot }) =>
          typeof id !== 'string' || !id || typeof snapshot !== 'string' || !snapshot,
      ) ||
      new Set(items.map(({ id }) => id)).size !== items.length
    )
      return null;
    const revision = await this.db.transact<number | null>(
      MUTATION_STORES,
      'readwrite',
      (tx, finish) => {
        const events = tx.objectStore('events');
        const meta = tx.objectStore('meta');
        const verify = (i: number) => {
          const item = items[i];
          if (!item) {
            for (const { id } of items) events.delete(id);
            readRequest(tx, meta.get('revision'), (current: Revision | undefined) => {
              const revision = (current?.value ?? 0) + 1;
              meta.put({ key: 'revision', value: revision });
              finish(revision);
            });
            return;
          }
          readRequest(tx, events.get(item.id), (row: ScrobbleEvent | undefined) => {
            const current = row && localHistoryItem(row, day, cutoff);
            if (!current || current.snapshot !== item.snapshot) {
              finish(null);
              return;
            }
            this.hasRetentionDependencies(tx, item.id, (protectedRow) => {
              if (protectedRow) finish(null);
              else verify(i + 1);
            });
          });
        };
        verify(0);
      },
    );
    if (revision === null) return null;
    await this.notify(revision);
    return items.length;
  }

  /** Query authoritative stores even if a History projection contains no delivery or session flags. */
  private hasRetentionDependencies(
    tx: IDBTransaction,
    id: string,
    finish: (protectedRow: boolean) => void,
  ): void {
    const meta = tx.objectStore('meta');
    const requests = [
      tx.objectStore('queue').index('byEventId').getKey(id),
      tx.objectStore('receipts').index('byEventId').getKey(id),
      tx.objectStore('sessions').index('byOccurrence').getKey(id),
      tx.objectStore('revisions').getKey(IDBKeyRange.bound([id], [id, []], false, true)),
      meta.getKey(archivedReceiptRange(id)),
      meta.getKey(triageAuditRange(id)),
    ];
    let left = requests.length;
    let protectedRow = false;
    for (const request of requests) {
      readRequest(tx, request, (key) => {
        protectedRow ||= key !== undefined;
        if (--left === 0) finish(protectedRow);
      });
    }
  }

  historySnapshot(max: number): Promise<ScrobbleEvent[]> {
    return this.db.transact(['events'], 'readonly', (tx, finish) => {
      const store = tx.objectStore('events');
      readRequest(tx, store.count(), (count) => {
        if (count > max)
          throw new Error(
            'Complete export exceeds the 25,000-record limit. No archive was written; all records remain in History.',
          );
        scan(tx, store.index('byCreatedAt'), null, 'next', max + 1, finish);
      });
    });
  }

  /** Bounded statistics sample and its exact total from one consistent snapshot. */
  statisticsSample(max: number): Promise<{ events: ScrobbleEvent[]; total: number }> {
    if (!Number.isSafeInteger(max) || max < 1 || max > 25000) {
      return Promise.reject(new RangeError('Invalid statistics sample size'));
    }
    return this.db.transact(['events'], 'readonly', (tx, finish) => {
      const store = tx.objectStore('events');
      readRequest(tx, store.count(), (total) => {
        scan<ScrobbleEvent>(tx, store.index('byCreatedAt'), null, 'prev', max, (events) => {
          finish({ events, total });
        });
      });
    });
  }

  historyCount(): Promise<number> {
    return this.db.transact(['events'], 'readonly', (tx, finish) => {
      readRequest(tx, tx.objectStore('events').count(), finish);
    });
  }

  historyPage(
    limit = 100,
    before?: Cursor,
    filters: HistoryFilters = {},
  ): Promise<ScrobbleEvent[]> {
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000) {
      return Promise.reject(new RangeError('History page size must be 1–1000'));
    }
    return this.db.transact<ScrobbleEvent[]>(['events'], 'readonly', (tx, finish) => {
      const events = tx.objectStore('events');
      const index = events.index('byCreatedAt');
      const lower: IDBValidKey = [filters.since ?? 0];
      const upper: IDBValidKey = [filters.until ?? Number.MAX_SAFE_INTEGER, []];
      const civilFilter = Boolean(filters.sinceDay || filters.untilDay);
      const rows: ScrobbleEvent[] = [];

      function finishCalendarPage() {
        if (!civilFilter) {
          finish(rows);
          return;
        }
        // Normal capture keeps the bounded timestamp scan above. Only manual IDs need the
        // second cursor: their recorded day may differ from the browser-local timestamp day.
        // The ASCII character after '-' is '.', so this range includes exactly this prefix.
        const manualKeys = IDBKeyRange.bound(
          MANUAL_HISTORY_CONNECTOR + '-',
          MANUAL_HISTORY_CONNECTOR + '.',
          false,
          true,
        );
        readRequest(tx, events.openCursor(manualKeys), (cursor) => {
          if (!cursor) {
            finish(rows);
            return;
          }
          const row = cursor.value as ScrobbleEvent;
          const key: Cursor = [row.createdAt, row.id];
          if (
            manualHistoryDay(row) &&
            (!before || indexedDB.cmp(key, before) < 0) &&
            matchesHistory(row, filters)
          ) {
            // Maintain the existing descending IndexedDB [timestamp, ID] ordering and
            // bounded memory while combining rows from the two cursors.
            let first = 0;
            let last = rows.length;
            while (first < last) {
              const middle = Math.floor((first + last) / 2);
              const pivot = rows[middle]!;
              if (indexedDB.cmp([pivot.createdAt, pivot.id], key) > 0) first = middle + 1;
              else last = middle;
            }
            if (first < limit) {
              rows.splice(first, 0, row);
              if (rows.length > limit) rows.pop();
            }
          }
          cursor.continue();
        });
      }

      if (indexedDB.cmp(lower, upper) > 0 || (before && indexedDB.cmp(before, lower) <= 0)) {
        finishCalendarPage();
        return;
      }
      const useBefore = before && indexedDB.cmp(before, upper) < 0;
      const range = IDBKeyRange.bound(lower, useBefore ? before : upper, false, !!useBefore);
      const req = index.openCursor(range, 'prev');
      readRequest(tx, req, (cursor) => {
        if (!cursor) {
          finishCalendarPage();
          return;
        }
        const row = cursor.value as ScrobbleEvent;
        if ((!civilFilter || !manualHistoryDay(row)) && matchesHistory(row, filters))
          rows.push(row);
        if (rows.length === limit) finishCalendarPage();
        else cursor.continue();
      });
    });
  }

  dueJobs(now: number, limit = 100): Promise<LedgerJob[]> {
    if (
      !Number.isSafeInteger(now) ||
      now < 0 ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 1000
    ) {
      return Promise.reject(new RangeError('Invalid due-job query'));
    }
    return this.db.transact<LedgerJob[]>(['queue'], 'readonly', (tx, finish) => {
      const range = IDBKeyRange.bound(['pending', 0], ['pending', now + 1], false, true);
      scan(tx, tx.objectStore('queue').index('byDue'), range, 'next', limit, finish);
    });
  }
}
