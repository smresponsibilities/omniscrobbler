import { isCancelledEvent } from '../core/queue';
import type { ScrobbleEvent } from '../types';

const WEEK_MS = 7 * 86_400_000;

function startOfDay(time: number): number {
  const date = new Date(time);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

/** "Today", "Yesterday", else a short date. Calendar days, so 23:55 last night is yesterday. */
export function dayLabel(time: number, now = Date.now()): string {
  const days = Math.round((startOfDay(now) - startOfDay(time)) / 86_400_000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return new Date(time).toLocaleDateString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
}

export interface DayGroup {
  label: string;
  rows: ScrobbleEvent[];
}

/** Splits an already-sorted page into day runs without reordering it. */
export function groupByDay(rows: readonly ScrobbleEvent[], now = Date.now()): DayGroup[] {
  const groups: DayGroup[] = [];
  for (const row of rows) {
    const label = dayLabel(row.createdAt, now);
    if (groups.at(-1)?.label === label) groups.at(-1)!.rows.push(row);
    else groups.push({ label, rows: [row] });
  }
  return groups;
}

export interface HistorySummary {
  week: number;
  waiting: number;
  failed: number;
}

export function historySummary(rows: readonly ScrobbleEvent[], now = Date.now()): HistorySummary {
  const summary = { week: 0, waiting: 0, failed: 0 };
  for (const row of rows) {
    if (now - row.createdAt <= WEEK_MS) summary.week++;
    if (row.status === 'queued' || row.status === 'needs-confirmation') summary.waiting++;
    if (row.status === 'failed' && !isCancelledEvent(row)) summary.failed++;
  }
  return summary;
}
