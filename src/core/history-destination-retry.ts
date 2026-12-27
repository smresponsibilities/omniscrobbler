import type { ScrobbleEvent } from '../types';
import { readRequest } from './ledger/database';
import type { LedgerJob, LedgerReceipt } from './ledger/ledger';
import { applicationLedger, applicationLedgerDatabase } from './ledger/runtime';
import { isLocalOnlyOccurrence } from './media-identity';
import { isCancelledEvent } from './queue';
import { allowedCandidates, loadSitePolicies, SITE_POLICY_KEY } from './site-policy';
import { withStorageLock } from './storage';

const MAX_DESTINATIONS = 32;

export interface HistoryRetryTarget {
  destinationId: string;
  basis: string;
}
export interface HistoryRetryReview {
  targets: HistoryRetryTarget[];
  uncertain: boolean;
  held: boolean;
}

function expectedTarget(row: ScrobbleEvent, receipt: LedgerReceipt) {
  return {
    destinationId: receipt.backendId,
    // A local, in-memory comparison only. The UI does not render or log this field.
    basis: JSON.stringify([
      row.id,
      row.createdAt,
      row.state,
      row.resolved,
      Object.entries(row.destinationUnits ?? {}).find(([id]) => id === receipt.backendId)?.[1],
      receipt,
    ]),
  };
}

function eligible(row: ScrobbleEvent, receipt: LedgerReceipt, jobs: LedgerJob[]): boolean {
  return (
    (row.status === 'failed' || row.status === 'queued') &&
    !row.startedOnly &&
    !row.resolutionPending &&
    !isLocalOnlyOccurrence(row) &&
    !isCancelledEvent(row) &&
    receipt.eventId === row.id &&
    receipt.outcome === 'failed' &&
    receipt.retrySource === 'ordinary' &&
    typeof receipt.accountId === 'string' &&
    receipt.accountId.length > 0 &&
    !receipt.claimToken?.startsWith('cs-102:') &&
    row.destinationIds?.includes(receipt.backendId) === true &&
    row.delivered[receipt.backendId] === 'failed' &&
    !jobs.some((job) => job.backendId === receipt.backendId)
  );
}

/** Read one occurrence and its durable delivery evidence in one snapshot without scheduling it. */
export async function reviewHistoryDeliveryRetry(id: string): Promise<HistoryRetryReview | null> {
  const policies = await loadSitePolicies().catch(() => undefined);
  if (!policies) return null;
  const db = await applicationLedgerDatabase();
  return db.transact(['events', 'queue', 'receipts'], 'readonly', (tx, finish) => {
    const forOccurrence = (name: 'queue' | 'receipts') =>
      tx
        .objectStore(name)
        .index('byEventId')
        .getAll(id, MAX_DESTINATIONS + 1);
    readRequest(tx, tx.objectStore('events').get(id), (row: ScrobbleEvent | undefined) => {
      if (!row || isCancelledEvent(row) || isLocalOnlyOccurrence(row)) return finish(null);
      readRequest(tx, forOccurrence('queue'), (jobs: LedgerJob[]) => {
        readRequest(tx, forOccurrence('receipts'), (receipts: LedgerReceipt[]) => {
          if (jobs.length > MAX_DESTINATIONS || receipts.length > MAX_DESTINATIONS)
            return finish(null);
          const targets = receipts
            .filter(
              (receipt) =>
                eligible(row, receipt, jobs) &&
                allowedCandidates(row, [{ id: receipt.backendId }], policies).length === 1,
            )
            .map((receipt) => expectedTarget(row, receipt));
          finish({
            targets,
            uncertain: receipts.some((receipt) => receipt.outcome === 'uncertain'),
            held:
              receipts.filter((receipt) => receipt.outcome === 'failed').length > targets.length,
          });
        });
      });
    });
  });
}

/** Restore only the selected, unchanged failed receipt, on its original account and unit. */
export async function queueHistoryDestinationRetry(
  id: string,
  request: HistoryRetryTarget,
  now = Date.now(),
): Promise<boolean> {
  if (!Number.isSafeInteger(now) || now < 0) return false;
  const ledger = await applicationLedger();
  return withStorageLock(SITE_POLICY_KEY, async () => {
    const policies = await loadSitePolicies().catch(() => undefined);
    if (!policies) return false;
    return ledger.mutate(id, (prior) => {
      const row = prior.event;
      const receipt = prior.receipts.find(({ backendId }) => backendId === request.destinationId);
      if (
        !row ||
        !receipt ||
        !eligible(row, receipt, prior.jobs) ||
        allowedCandidates(row, [{ id: receipt.backendId }], policies).length !== 1 ||
        expectedTarget(row, receipt).basis !== request.basis
      )
        return null;
      const { backendId, accountId } = receipt;
      const job: LedgerJob = {
        eventId: id,
        backendId,
        accountId,
        status: 'pending',
        nextAttemptAt: Math.max(now, row.undoUntil ?? 0),
        attempts: 0,
      };
      const jobs = [...prior.jobs, job];
      const receipts = prior.receipts.filter((item) => item.backendId !== backendId);
      const delivered = { ...row.delivered };
      const backendRetry = { ...row.backendRetry };
      delete delivered[backendId];
      delete backendRetry[backendId];
      return {
        ...prior,
        jobs,
        receipts,
        event: {
          ...row,
          status: 'queued',
          delivered,
          backendRetry,
          attempts: Math.max(0, ...Object.values(backendRetry).map((item) => item.attempts)),
          nextAttemptAt: Math.min(...jobs.map((item) => item.nextAttemptAt)),
          lastError:
            receipts.find((item) => item.outcome !== 'ok' && item.lastError)?.lastError ??
            (receipts.some((item) => item.outcome === 'uncertain')
              ? 'Delivery interrupted before confirmation; outcome uncertain'
              : undefined),
        },
      };
    });
  });
}
