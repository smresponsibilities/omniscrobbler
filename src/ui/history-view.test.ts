import { describe, expect, it } from 'vitest';
import { dayLabel, groupByDay, historySummary } from './history-view';
import type { ScrobbleEvent } from '../types';

const NOW = new Date(2026, 11, 29, 15, 0).getTime();
const DAY = 86_400_000;

function event(id: string, createdAt: number, extra: Partial<ScrobbleEvent> = {}): ScrobbleEvent {
  return {
    id,
    createdAt,
    status: 'sent',
    state: { kind: 'movie', rawTitle: id, progress: 1 },
    ...extra,
  } as ScrobbleEvent;
}

describe('dayLabel', () => {
  it('names today and yesterday by calendar day, not by 24 hours', () => {
    expect(dayLabel(new Date(2026, 11, 29, 0, 5).getTime(), NOW)).toBe('Today');
    expect(dayLabel(new Date(2026, 11, 28, 23, 55).getTime(), NOW)).toBe('Yesterday');
  });

  it('dates anything older', () => {
    const label = dayLabel(NOW - 5 * DAY, NOW);
    expect(label).not.toBe('Today');
    expect(label).not.toBe('Yesterday');
    expect(label).toMatch(/24/);
  });
});

describe('groupByDay', () => {
  it('keeps the given order and starts a group when the day changes', () => {
    const rows = [event('a', NOW - 60_000), event('b', NOW - 120_000), event('c', NOW - DAY)];
    const groups = groupByDay(rows, NOW);
    expect(groups.map((group) => group.label)).toEqual(['Today', 'Yesterday']);
    expect(groups[0]?.rows.map((row) => row.id)).toEqual(['a', 'b']);
    expect(groups[1]?.rows.map((row) => row.id)).toEqual(['c']);
  });

  it('returns nothing for no rows', () => {
    expect(groupByDay([], NOW)).toEqual([]);
  });
});

describe('historySummary', () => {
  it('counts the last 7 days, waiting deliveries and failures', () => {
    const rows = [
      event('sent', NOW - DAY),
      event('queued', NOW - 2 * DAY, { status: 'queued' }),
      event('confirm', NOW - 3 * DAY, { status: 'needs-confirmation' }),
      event('failed', NOW - 4 * DAY, { status: 'failed', lastError: 'HTTP 500' }),
      event('old', NOW - 9 * DAY),
    ];
    expect(historySummary(rows, NOW)).toEqual({ week: 4, waiting: 2, failed: 1 });
  });
});
