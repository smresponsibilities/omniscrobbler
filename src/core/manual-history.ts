import type { ScrobbleEvent } from '../types';
import { applicationLedger } from './ledger/runtime';
import {
  buildManualHistoryRecord,
  isManualHistoryRecord,
  manualHistoryBasis,
  manualHistoryInput,
  manualHistoryTime,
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
