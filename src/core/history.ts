import { update } from './storage';
import type { ScrobbleEvent } from '../types';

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
