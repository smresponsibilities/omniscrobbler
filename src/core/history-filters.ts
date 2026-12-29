import { isManualHistoryRecord, manualHistoryDay } from './manual-history-record';
import type { MediaKind, ScrobbleEvent } from '../types';

export type HistoryStatus =
  'started' | 'completed' | 'manual' | 'review' | 'queued' | 'sent' | 'failed' | 'void';

export interface HistoryFilters {
  query?: string;
  since?: number;
  until?: number;
  /** Only the civil-date History controls supply these; timestamp-only callers stay unchanged. */
  sinceDay?: string;
  untilDay?: string;
  kind?: MediaKind | '';
  source?: string;
  status?: HistoryStatus | '';
}

export function matchesHistory(row: ScrobbleEvent, filters: HistoryFilters): boolean {
  const civilDay = filters.sinceDay || filters.untilDay ? manualHistoryDay(row) : undefined;
  if (civilDay) {
    if (filters.sinceDay && civilDay < filters.sinceDay) return false;
    if (filters.untilDay && civilDay > filters.untilDay) return false;
  } else {
    if (filters.since !== undefined && row.createdAt < filters.since) return false;
    if (filters.until !== undefined && row.createdAt > filters.until) return false;
  }
  if (filters.kind && filters.kind !== row.state.kind) return false;
  const needle = filters.query?.trim().toLowerCase();
  if (
    needle &&
    ![row.state.rawTitle, row.resolved?.title, row.reviewTitle, row.state.creator].some((title) =>
      title?.toLowerCase().includes(needle),
    )
  )
    return false;
  const source = filters.source?.trim().toLowerCase();
  if (source) {
    let host = '';
    try {
      host = new URL(row.state.url).hostname.toLowerCase();
    } catch {
      // A malformed historical URL is not a valid hostname.
    }
    if (!host.includes(source) && !row.state.connectorId.toLowerCase().includes(source))
      return false;
  }
  const cancelled = row.status === 'failed' && row.lastError === 'Cancelled by user';
  switch (filters.status) {
    case 'void':
      return cancelled;
    case 'started':
      return !cancelled && row.startedOnly === true;
    case 'completed':
      return !cancelled && !row.startedOnly;
    case 'manual':
      return isManualHistoryRecord(row);
    case 'review':
      return !cancelled && row.status === 'needs-confirmation';
    case 'queued':
    case 'sent':
    case 'failed':
      return !cancelled && !row.startedOnly && row.status === filters.status;
    default:
      return true;
  }
}
