import type { ScrobbleEvent } from '../types';
import { applicationLedger } from './ledger/runtime';
import {
  buildManualHistoryRecord,
  isManualHistoryRecord,
  manualHistoryBasis,
  manualHistoryInput,
  manualHistoryTime,
  portableManualHistoryRecord,
  type ManualHistoryDraft,
} from './manual-history-record';

export type ManualHistorySave =
  { status: 'saved' | 'unchanged'; event: ScrobbleEvent } | { status: 'changed' };

/** An explicit History form action; no route to tracking, matching or delivery. */
export async function saveManualHistory(
  draft: ManualHistoryDraft,
  intent: { id: string; expectedBasis?: string },
  now = Date.now(),
): Promise<ManualHistorySave> {
  const input = manualHistoryInput(draft);
  const time = manualHistoryTime(input.date, now);
  // Validate the caller's submission identity even when the occurrence was deleted meanwhile.
  const proposed = buildManualHistoryRecord(intent.id, input, time);
  const ledger = await applicationLedger();
  let result: ManualHistorySave = { status: 'changed' };
  await ledger.mutate(intent.id, (prior) => {
    const current = prior.event;
    if (prior.jobs.length || prior.receipts.length || prior.sessions.length) return null;
    if (!current) {
      if (intent.expectedBasis !== undefined) return null; // A stale edit cannot recreate a deletion.
      result = { status: 'saved', event: proposed };
      return { ...prior, event: proposed };
    }
    if (!isManualHistoryRecord(current)) return null;
    const before = manualHistoryBasis(current);
    const next = buildManualHistoryRecord(
      intent.id,
      input,
      current.manualDate === input.date ? current.createdAt : time,
      true,
    );
    if (intent.expectedBasis === undefined || intent.expectedBasis === before) {
      if (before === manualHistoryBasis(next)) {
        result = { status: 'unchanged', event: current };
        return null;
      }
      if (intent.expectedBasis !== undefined) {
        result = { status: 'saved', event: next };
        return { ...prior, event: next };
      }
    }
    return null;
  });
  return result;
}

export const MANUAL_HISTORY_UNDO_MS = 10_000;

/** Ephemeral UI receipt. Never store it in IndexedDB, settings, backups or sync. */
export interface ManualHistoryUndo {
  readonly event: ScrobbleEvent;
  readonly revision: number;
  readonly removedAt: number;
}

export async function deleteManualHistory(
  entry: ScrobbleEvent,
  now = Date.now(),
): Promise<ManualHistoryUndo | undefined> {
  if (!isManualHistoryRecord(entry) || !Number.isSafeInteger(now) || now < 0) return undefined;
  const basis = manualHistoryBasis(entry);
  const ledger = await applicationLedger();
  let removed: ScrobbleEvent | undefined;
  const revision = await ledger.mutateWithRevision(entry.id, (prior) => {
    if (!prior.event || prior.jobs.length || prior.receipts.length || prior.sessions.length)
      return null;
    if (!isManualHistoryRecord(prior.event) || manualHistoryBasis(prior.event) !== basis)
      return null;
    removed = portableManualHistoryRecord(prior.event);
    return removed ? { ...prior, event: undefined } : null;
  });
  return revision !== null && removed ? { event: removed, revision, removedAt: now } : undefined;
}

export async function undoManualHistoryDeletion(
  receipt: ManualHistoryUndo,
  now = Date.now(),
): Promise<boolean> {
  if (
    !Number.isSafeInteger(now) ||
    !Number.isSafeInteger(receipt.revision) ||
    receipt.revision < 1 ||
    !Number.isSafeInteger(receipt.removedAt) ||
    receipt.removedAt < 0 ||
    now < receipt.removedAt ||
    now - receipt.removedAt >= MANUAL_HISTORY_UNDO_MS
  )
    return false;
  const event = portableManualHistoryRecord(receipt.event);
  if (!event) return false;
  const ledger = await applicationLedger();
  const restored = await ledger.mutateWithRevision(
    event.id,
    (prior) => {
      if (prior.event || prior.jobs.length || prior.receipts.length || prior.sessions.length)
        return null;
      return { ...prior, event };
    },
    receipt.revision,
  );
  return restored !== null;
}
