import type { ScrobbleEvent } from '../types';
import { cutoffDay } from './history-cutoff';
import { isManualHistoryRecord, portableManualHistoryRecord } from './manual-history-record';
import { isLocalOnlyOccurrence } from './media-identity';

export const LOCAL_HISTORY_BATCH = 100;
// The index uses timestamps; a manually entered civil date can map to the following UTC day.
export const CIVIL_LOOKAHEAD_MS = 2 * 86_400_000;

export interface RetentionItem {
  id: string;
  title: string;
  date: string;
  source: 'manual' | 'capture';
  snapshot: string;
}

export interface LocalHistoryPreview {
  day: string;
  items: RetentionItem[];
  total: number;
  bytes: number;
  more: boolean;
}

export function localHistoryCutoff(day: string): number {
  const cutoff = cutoffDay(day);
  if (cutoff < 0) throw new Error('Choose a date in 1970 or later.');
  return cutoff;
}

/** A completed record without evidence, work, or intent to deliver. No reliance on a UI label. */
export function localHistoryItem(
  row: ScrobbleEvent,
  day: string,
  cutoff: number,
): RetentionItem | undefined {
  if (
    !row ||
    typeof row.id !== 'string' ||
    !row.id ||
    !Number.isSafeInteger(row.createdAt) ||
    row.createdAt < 0 ||
    row.createdAt > 8_640_000_000_000_000 ||
    row.status !== 'pending' ||
    row.resolutionPending !== false ||
    (row.startedOnly !== undefined && row.startedOnly !== false) ||
    row.attempts !== 0 ||
    !row.state ||
    typeof row.state.rawTitle !== 'string' ||
    !row.state.rawTitle.trim() ||
    !row.delivered ||
    Object.keys(row.delivered).length ||
    row.destinationIds?.length ||
    Object.keys(row.destinationUnits ?? {}).length ||
    Object.keys(row.backendRetry ?? {}).length ||
    row.expandDestinations ||
    row.undoUntil !== undefined ||
    row.nextAttemptAt !== undefined ||
    row.lastError !== undefined ||
    row.releaseReview === 'unreviewed' ||
    row.releaseReview === 'review-match' ||
    // A canonical witness can change future chapter matching even without a delivery receipt.
    (row.state.connectorId === 'mangadex' && !isLocalOnlyOccurrence(row))
  )
    return undefined;
  const manual = isManualHistoryRecord(row);
  if (manual && !portableManualHistoryRecord(row)) return undefined;
  if (manual ? !row.manualDate || row.manualDate >= day : row.createdAt >= cutoff) return undefined;
  return {
    id: row.id,
    title: row.resolved?.title || row.state.rawTitle,
    date: manual ? row.manualDate! : new Date(row.createdAt).toISOString().slice(0, 10),
    source: manual ? 'manual' : 'capture',
    snapshot: JSON.stringify(row),
  };
}

export async function historyOriginEstimate(storage: StorageManager | undefined) {
  try {
    const estimate = await storage?.estimate();
    const { usage, quota } = estimate ?? {};
    if (
      typeof usage === 'number' &&
      Number.isFinite(usage) &&
      usage >= 0 &&
      typeof quota === 'number' &&
      Number.isFinite(quota) &&
      quota > 0
    )
      return { usage, quota };
  } catch {
    // The built-in origin estimate is optional; it is not required to preview or delete rows.
  }
  return undefined;
}
