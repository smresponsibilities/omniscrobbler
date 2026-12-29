import { isManualHistoryRecord } from '../manual-history-record';
import { isPortableOccurrenceId, portableMediaUrl, portableText } from '../portable-history-fields';
import type { MediaKind, ScrobbleEvent } from '../../types';
import { eventDisplayTitle } from '../../ui/format';
import { archivedReceiptRange, archivedReceiptsRange } from '../ledger/backfill-records';
import { readRequest, type LedgerDatabase } from '../ledger/database';
import { readProjectionRevision } from '../ledger/projection-revision';
import type { LedgerJob, LedgerReceipt } from '../ledger/ledger';
import type {
  DeliveryStatus,
  PortableDelivery,
  PortableOccurrence,
  StreamFilter,
  StreamOptions,
} from './streaming-contract';

type Cursor = [number, string];

export interface StreamSelection {
  filter: StreamFilter;
  pageSize: number;
  signal?: AbortSignal;
}

export type ScanRecord =
  | { kind: 'occurrence'; value: PortableOccurrence; active: boolean; source: ScrobbleEvent }
  | { kind: 'malformed' };

interface Page {
  records: ScanRecord[];
  cursor?: Cursor;
  scanned: number;
}

const KINDS: readonly MediaKind[] = ['movie', 'show', 'anime', 'manga', 'novel'];
const MAX_DATE = 8_640_000_000_000_000;

function timestamp(value: unknown): value is number {
  return (
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= MAX_DATE
  );
}

function backendId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z][a-z0-9-]{0,63}$/.test(value);
}

export function selection(options: StreamOptions = {}): StreamSelection {
  const filter = structuredClone(options.filter ?? {});
  const pageSize = options.pageSize ?? 100;
  if (
    !Number.isSafeInteger(pageSize) ||
    pageSize < 1 ||
    pageSize > 1000 ||
    (filter.since !== undefined && !timestamp(filter.since)) ||
    (filter.until !== undefined && !timestamp(filter.until)) ||
    (filter.since ?? 0) > (filter.until ?? MAX_DATE) ||
    (filter.kinds !== undefined &&
      (!Array.isArray(filter.kinds) || filter.kinds.some((kind) => !KINDS.includes(kind)))) ||
    (filter.destinationId !== undefined && !backendId(filter.destinationId)) ||
    (filter.accountId !== undefined &&
      (!filter.destinationId || typeof filter.accountId !== 'string' || !filter.accountId.trim()))
  )
    throw new RangeError('Invalid history stream selection');
  return { filter, pageSize, signal: options.signal };
}

function eligibleActivity(event: ScrobbleEvent): boolean {
  return (
    !(event.status === 'failed' && event.lastError === 'Cancelled by user') &&
    event.status !== 'needs-confirmation' &&
    !event.resolutionPending &&
    !event.startedOnly
  );
}

function finitePositive(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function project(
  event: ScrobbleEvent,
  deliveries: readonly PortableDelivery[],
): PortableOccurrence | undefined {
  const state = event.state;
  if (
    !isPortableOccurrenceId(event.id) ||
    !timestamp(event.createdAt) ||
    !state ||
    !KINDS.includes(state.kind) ||
    typeof state.rawTitle !== 'string' ||
    !state.rawTitle ||
    !Number.isFinite(state.progress) ||
    state.progress < 0 ||
    state.progress > 1.05
  )
    return undefined;

  return {
    id: event.id,
    createdAt: event.createdAt,
    ...(isManualHistoryRecord(event) && event.manualDate ? { manualDate: event.manualDate } : {}),
    kind: state.kind,
    title: portableText(eventDisplayTitle(event)),
    url: portableMediaUrl(state.url),
    creator: typeof state.creator === 'string' ? portableText(state.creator) : undefined,
    season: finitePositive(state.season),
    episode: finitePositive(state.episode),
    chapter: finitePositive(state.chapter),
    volume: finitePositive(state.volume),
    progress: Math.min(1, state.progress),
    ...(event.startedOnly ? { startedOnly: true } : {}),
    deliveries: isManualHistoryRecord(event) ? [] : deliveries,
  };
}

const PRIORITY: Record<DeliveryStatus, number> = {
  delivered: 2,
  failed: 2,
  pending: 3,
  uncertain: 4,
};

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/** Keep the account generation internal. Export only allowlisted delivery labels. */
function deliveryCollector(filter: StreamFilter) {
  const evidence = new Map<string, PortableDelivery>();
  function add(
    destinationId: string,
    accountId: string | undefined,
    status: DeliveryStatus,
    outcomeAt?: number,
  ): void {
    if (
      !backendId(destinationId) ||
      (filter.destinationId !== undefined && destinationId !== filter.destinationId) ||
      (filter.accountId !== undefined && accountId !== filter.accountId)
    )
      return;
    const key = JSON.stringify([destinationId, accountId ?? null]);
    const value = {
      destinationId,
      status,
      ...(timestamp(outcomeAt) ? { outcomeAt } : {}),
    };
    const prior = evidence.get(key);
    if (
      !prior ||
      PRIORITY[status] > PRIORITY[prior.status] ||
      (PRIORITY[status] === PRIORITY[prior.status] &&
        ((value.outcomeAt ?? -1) > (prior.outcomeAt ?? -1) ||
          ((value.outcomeAt ?? -1) === (prior.outcomeAt ?? -1) &&
            status === 'failed' &&
            prior.status === 'delivered')))
    )
      evidence.set(key, value);
  }
  function receipt(row: LedgerReceipt): void {
    if (!row || !['ok', 'failed', 'uncertain'].includes(row.outcome)) return;
    add(
      row.backendId,
      row.accountId,
      row.outcome === 'ok' ? 'delivered' : row.outcome,
      row.outcomeAt,
    );
  }
  function job(row: LedgerJob): void {
    if (!row || !['pending', 'inflight'].includes(row.status)) return;
    add(
      row.backendId,
      row.accountId,
      row.status === 'inflight' ? 'uncertain' : 'pending',
      row.outcomeAt,
    );
  }
  function values(): PortableDelivery[] {
    return Array.from(evidence.entries())
      .sort(([left], [right]) => compareText(left, right))
      .map(([, value]) => value);
  }
  return { receipt, job, values };
}

/** The migration marker and revision are read in the same transaction as each page. */
function readFence(tx: IDBTransaction, finish: (revision: number) => void): void {
  const meta = tx.objectStore('meta');
  readRequest(tx, meta.get('migrationVersion'), (marker) => {
    if (marker?.value !== 1) throw new Error('Ledger migration not committed');
    readProjectionRevision(tx, finish);
  });
}

export function streamRevision(database: LedgerDatabase): Promise<number> {
  return database.transact(['meta'], 'readonly', readFence);
}

function assertRevision(expected: number, current: number): void {
  if (current !== expected) throw new Error('History changed; restart the export or analysis');
}

function visit<T>(
  tx: IDBTransaction,
  source: IDBObjectStore | IDBIndex,
  range: IDBKeyRange,
  signal: AbortSignal | undefined,
  consume: (row: T) => void,
  done: () => void,
): void {
  readRequest(tx, source.openCursor(range), (cursor) => {
    signal?.throwIfAborted();
    if (!cursor) {
      done();
      return;
    }
    consume(cursor.value as T);
    cursor.continue();
  });
}

/** Check presence in the same revision-fenced transaction, without cloning delivery records. */
function readDeliverySources(
  tx: IDBTransaction,
  signal: AbortSignal | undefined,
  done: (available: [boolean, boolean, boolean]) => void,
): void {
  const probes = [
    tx.objectStore('receipts').openKeyCursor(),
    tx.objectStore('meta').openKeyCursor(archivedReceiptsRange()),
    tx.objectStore('queue').openKeyCursor(),
  ];
  const available: [boolean, boolean, boolean] = [false, false, false];
  let pending = probes.length;
  for (const [position, request] of probes.entries()) {
    readRequest(tx, request, (cursor) => {
      signal?.throwIfAborted();
      available[position] = cursor !== null;
      if (--pending === 0) done(available);
    });
  }
}

function readPage(
  database: LedgerDatabase,
  settings: StreamSelection,
  expected: number,
  after?: Cursor,
): Promise<Page> {
  const { filter, pageSize, signal } = settings;
  signal?.throwIfAborted();
  return database.transact(['events', 'receipts', 'queue', 'meta'], 'readonly', (tx, finish) => {
    readFence(tx, (revision) => {
      assertRevision(expected, revision);
      readDeliverySources(tx, signal, ([hasReceipts, hasArchived, hasQueue]) => {
        const lower = after ?? [filter.since ?? 0];
        // Array sorts after strings at the same timestamp; no Unicode sentinel is needed.
        const upper = [filter.until ?? MAX_DATE, []];
        const page: Page = { records: [], scanned: 0 };
        const range = IDBKeyRange.bound(lower, upper, after !== undefined);
        const index = tx.objectStore('events').index('byCreatedAt');
        readRequest(tx, index.openCursor(range, 'next'), (cursor) => {
          signal?.throwIfAborted();
          if (!cursor) {
            finish(page);
            return;
          }
          const event = cursor.value as ScrobbleEvent;
          page.cursor = cursor.key as Cursor;
          page.scanned++;
          const next = () => {
            if (page.scanned >= pageSize) finish(page);
            else cursor.continue();
          };
          if (filter.kinds !== undefined && !filter.kinds.includes(event.state?.kind)) {
            next();
            return;
          }
          const accept = (deliveries: PortableDelivery[]) => {
            if (filter.destinationId === undefined || deliveries.length) {
              const value = project(event, deliveries);
              if (!value) page.records.push({ kind: 'malformed' });
              else
                page.records.push({
                  kind: 'occurrence',
                  value,
                  active: eligibleActivity(event),
                  source: event,
                });
            }
            next();
          };
          if (!hasReceipts && !hasArchived && !hasQueue) {
            accept([]);
            return;
          }
          const collector = deliveryCollector(filter);
          const byEvent = IDBKeyRange.only(event.id);
          const visitQueue = () => {
            const emit = () => accept(collector.values());
            if (!hasQueue) emit();
            else
              visit<LedgerJob>(
                tx,
                tx.objectStore('queue').index('byEventId'),
                byEvent,
                signal,
                collector.job,
                emit,
              );
          };
          const visitArchived = () => {
            if (!hasArchived) visitQueue();
            else
              visit<{ receipt: LedgerReceipt }>(
                tx,
                tx.objectStore('meta'),
                archivedReceiptRange(event.id),
                signal,
                (row) => collector.receipt(row.receipt),
                visitQueue,
              );
          };
          if (!hasReceipts) visitArchived();
          else
            visit<LedgerReceipt>(
              tx,
              tx.objectStore('receipts').index('byEventId'),
              byEvent,
              signal,
              collector.receipt,
              visitArchived,
            );
        });
      });
    });
  });
}

/** Readonly page transactions finish before records are yielded to a consumer. */
export async function* scanHistory(
  database: LedgerDatabase,
  settings: StreamSelection,
  expected: number,
): AsyncGenerator<ScanRecord> {
  let after: Cursor | undefined;
  for (;;) {
    settings.signal?.throwIfAborted();
    const page = await readPage(database, settings, expected, after);
    for (const record of page.records) {
      settings.signal?.throwIfAborted();
      yield record;
    }
    if (page.scanned < settings.pageSize || !page.cursor) break;
    after = page.cursor;
  }
  settings.signal?.throwIfAborted();
  assertRevision(expected, await streamRevision(database));
}
