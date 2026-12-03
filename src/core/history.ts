import { get, update } from './storage';
import { scrobbleEventId } from './id';
import { saveCorrection, type PositionCorrection } from './confirmation';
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
  await update('history', (current) => {
    const map = new Map<string, ScrobbleEvent>();
    for (const item of current ?? []) map.set(item.id, item);
    for (const item of events) map.set(item.id, item);
    return capHistory([...map.values()]);
  });
}

/**
 * Newest-first view of history for the popup and options lists. History is stored in
 * append order, so the tail is the recent end; tie-break on id to stay stable when two
 * events share a createdAt millisecond. Deduplicates by id so legacy duplicates never crash UI keys.
 */
export function newestFirst(events: readonly ScrobbleEvent[], limit?: number): ScrobbleEvent[] {
  const ordered = [...events].sort(
    (a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0),
  );
  const seen = new Set<string>();
  const unique: ScrobbleEvent[] = [];
  for (const event of ordered) {
    if (seen.has(event.id)) continue;
    seen.add(event.id);
    unique.push(event);
  }
  return limit === undefined ? unique : unique.slice(0, Math.max(0, limit));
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

/**
 * Correct an existing scrobble's position fields (CS-077).
 * Re-stamps the idempotency key, remembers the correction as an alias for that raw title,
 * re-queues if not yet delivered, or marks as corrected if already delivered.
 */
export async function correctHistoryEntry(
  id: string,
  correction: PositionCorrection,
): Promise<ScrobbleEvent | null> {
  const history = (await get('history')) ?? [];
  const entry = history.find((e) => e.id === id);
  if (!entry) return null;

  const correctedState = {
    ...entry.state,
    ...(correction.season !== undefined ? { season: correction.season } : {}),
    ...(correction.episode !== undefined ? { episode: correction.episode } : {}),
    ...(correction.chapter !== undefined ? { chapter: correction.chapter } : {}),
  };

  const newId = await scrobbleEventId(
    {
      kind: correctedState.kind,
      title: correctedState.rawTitle,
      season: correctedState.season,
      episode: correctedState.episode,
      chapter: correctedState.chapter,
    },
    entry.createdAt,
  );

  await saveCorrection(entry.state.rawTitle, correction);

  const wasDelivered = entry.status === 'sent' || Object.values(entry.delivered).includes('ok');

  let updated: ScrobbleEvent;
  if (wasDelivered) {
    updated = {
      ...entry,
      id: newId,
      state: correctedState,
      status: 'sent',
      corrected: true,
    };
  } else {
    updated = {
      ...entry,
      id: newId,
      state: correctedState,
      status: 'queued',
      attempts: 0,
      nextAttemptAt: undefined,
      lastError: undefined,
    };
    await update('queue', (current) => {
      const q = (current ?? []).filter((e) => e.id !== id);
      return [...q, updated];
    });
  }

  await update('history', (current) => {
    return (current ?? []).map((e) => (e.id === id ? updated : e));
  });

  return updated;
}
