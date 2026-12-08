import { isCancelledEvent } from '../../core/queue';
import { eventDisplayTitle } from '../../ui/format';
import type { ScrobbleEvent } from '../../types';

export type WeekCount = { weekStart: string; count: number };
export type MonthCount = { month: string; count: number };
export type TitleCount = { title: string; count: number };
export type DayCount = { date: string; count: number; fill: string };

export function startOfWeek(date: Date): Date {
  const d = new Date(date);
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() - day + 1);
  d.setUTCHours(0, 0, 0, 0);
  return d;
}

export function weekKey(date: Date): string {
  return startOfWeek(date).toISOString().slice(0, 10);
}

export function monthKey(date: Date): string {
  return date.toISOString().slice(0, 7);
}

export function dayKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function colorForCount(count: number): string {
  if (count === 0) return '#f0f0f0';
  if (count === 1) return '#ffeda0';
  if (count === 2) return '#fed766';
  if (count === 3) return '#febc4c';
  if (count <= 5) return '#fd8d3c';
  return '#e53935';
}

/**
 * Bar heights for a plain-SVG chart, scaled against the busiest bucket so a quiet window
 * is still readable. An empty bucket keeps the minimum height (a visible zero), never 0.
 */
export function barHeights(counts: readonly number[], maxHeight: number, minHeight = 4): number[] {
  if (counts.length === 0) return [];
  const peak = Math.max(...counts);
  if (peak <= 0) return counts.map(() => minHeight);
  return counts.map((count) => Math.max(minHeight, Math.round((count / peak) * maxHeight)));
}

function eligibleActivity(event: ScrobbleEvent): boolean {
  return (
    Number.isFinite(event.createdAt) &&
    event.createdAt >= 0 &&
    !isCancelledEvent(event) &&
    event.status !== 'needs-confirmation' &&
    !event.resolutionPending &&
    !event.startedOnly
  );
}

export function weeklyCounts(events: ScrobbleEvent[], weeks = 12): WeekCount[] {
  // Generate the last N week-starts (oldest first) using UTC
  const today = startOfWeek(new Date());
  today.setUTCHours(0, 0, 0, 0);
  const weekStarts: string[] = [];
  for (let i = weeks - 1; i >= 0; i--) {
    const ws = new Date(today);
    ws.setUTCDate(ws.getUTCDate() - i * 7);
    weekStarts.push(ws.toISOString().slice(0, 10));
  }

  // Count events per week using UTC
  const counts = new Map<string, number>();
  for (const event of events.filter(eligibleActivity)) {
    const d = new Date(event.createdAt);
    d.setUTCHours(0, 0, 0, 0);
    const wk = weekKey(d);
    counts.set(wk, (counts.get(wk) ?? 0) + 1);
  }

  return weekStarts.map((ws) => ({ weekStart: ws, count: counts.get(ws) ?? 0 }));
}

export function monthlyCounts(events: ScrobbleEvent[], months = 12): MonthCount[] {
  // Generate the last N month keys (oldest first) using UTC
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const monthKeys: string[] = [];
  for (let i = months - 1; i >= 0; i--) {
    const d = new Date(today);
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() - i);
    monthKeys.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
  }

  // Count events per month using UTC
  const counts = new Map<string, number>();
  for (const event of events.filter(eligibleActivity)) {
    const d = new Date(event.createdAt);
    d.setUTCHours(0, 0, 0, 0);
    const mk = monthKey(d);
    counts.set(mk, (counts.get(mk) ?? 0) + 1);
  }

  return monthKeys.map((mk) => ({ month: mk, count: counts.get(mk) ?? 0 }));
}

export function topTitles(events: ScrobbleEvent[], limit = 10): TitleCount[] {
  const result = new Map<string, number>();
  for (const event of events.filter(eligibleActivity)) {
    const title = eventDisplayTitle(event);
    result.set(title, (result.get(title) ?? 0) + 1);
  }
  return Array.from(result.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([title, count]) => ({ title, count }));
}

export function dailyCounts(events: ScrobbleEvent[], days = 84): DayCount[] {
  // Generate the last N days (oldest first) using UTC to avoid timezone issues
  const dayKeys: string[] = [];
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  for (let i = days - 1; i >= 0; i--) {
    const dt = new Date(today);
    dt.setUTCDate(dt.getUTCDate() - i);
    dayKeys.push(dt.toISOString().slice(0, 10));
  }

  // Count events per day using UTC
  const counts = new Map<string, number>();
  for (const event of events.filter(eligibleActivity)) {
    const d = new Date(event.createdAt);
    d.setUTCHours(0, 0, 0, 0);
    const key = d.toISOString().slice(0, 10);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  return dayKeys.map((date) => {
    const count = counts.get(date) ?? 0;
    return { date, count, fill: colorForCount(count) };
  });
}

export interface PeriodComparison {
  currentCount: number;
  previousCount: number;
  delta: number;
  countDelta: number;
}

/**
 * Compare current and previous period activity.
 * Returns the previous period's count and the percentage delta (rounded to nearest integer).
 * If the previous period is empty (count 0), delta reads as 0 instead of NaN or Infinity.
 */
export function comparePeriods(
  current: number | readonly ScrobbleEvent[],
  previous?: number | readonly ScrobbleEvent[],
): PeriodComparison {
  const currentCount =
    typeof current === 'number' ? current : current.filter(eligibleActivity).length;
  const previousCount =
    previous === undefined
      ? 0
      : typeof previous === 'number'
        ? previous
        : previous.filter(eligibleActivity).length;
  const delta =
    previousCount === 0 ? 0 : Math.round(((currentCount - previousCount) / previousCount) * 100);
  const countDelta = currentCount - previousCount;

  return {
    currentCount,
    previousCount,
    delta,
    countDelta,
  };
}
