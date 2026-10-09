import { update } from './storage';
import type { ScrobbleEvent } from '../types';

/** Cap on the local log, per ARCHITECTURE.md section 9: oldest entries fall off the end. */
export const HISTORY_LIMIT = 5000;

/** Keep the newest `HISTORY_LIMIT` entries; the store itself is oldest-first. */
export function capHistory(events: ScrobbleEvent[]): ScrobbleEvent[] {
  return events.length <= HISTORY_LIMIT ? events : events.slice(events.length - HISTORY_LIMIT);
}

/**
 * Append to the local log, oldest entry first, bounded by `HISTORY_LIMIT`. Every writer goes
 * through here so the cap cannot be forgotten in one path (it was, before CS-068).
 */
export async function appendHistory(...events: ScrobbleEvent[]): Promise<void> {
  await update('history', (current) => capHistory([...(current ?? []), ...events]));
}

/**
 * Newest-first view of history for the popup and options lists. History is stored in
 * append order, so the tail is the recent end; tie-break on id to stay stable when two
 * events share a createdAt millisecond.
 */
export function newestFirst(events: readonly ScrobbleEvent[], limit?: number): ScrobbleEvent[] {
  const ordered = [...events].sort(
    (a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0),
  );
  return limit === undefined ? ordered : ordered.slice(0, Math.max(0, limit));
}

export interface PeriodFilter {
  since?: number;
  until?: number;
}

/** Pure period filter over createdAt (epoch milliseconds inclusive). */
export function filterHistoryByPeriod(
  events: readonly ScrobbleEvent[],
  period: PeriodFilter,
): ScrobbleEvent[] {
  return events.filter((event) => {
    if (period.since !== undefined && event.createdAt < period.since) return false;
    if (period.until !== undefined && event.createdAt > period.until) return false;
    return true;
  });
}

/** Case-insensitive substring match on the raw page title; empty query keeps everything. */
export function filterHistory(events: ScrobbleEvent[], query: string): ScrobbleEvent[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return events;
  return events.filter((event) => event.state.rawTitle.toLowerCase().includes(needle));
}

/**
 * Local-only delete of one entry. It never un-scrobbles to a backend; delivery state is
 * not consulted or rolled back.
 */
export async function deleteHistoryEntry(id: string): Promise<void> {
  await update('history', (current) => current?.filter((event) => event.id !== id) ?? []);
}

/** Local-only wipe into a valid empty array, so readers never see a missing key. */
export async function clearHistory(): Promise<void> {
  await update('history', () => []);
}
