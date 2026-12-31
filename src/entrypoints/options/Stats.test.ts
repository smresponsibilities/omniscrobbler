import { describe, expect, it, vi } from 'vitest';
import { CANCELLED_ERROR } from '../../core/queue';
import {
  barHeights,
  comparePeriods,
  dailyCounts,
  monthlyCounts,
  topTitles,
  weeklyCounts,
} from './stats';

describe('barHeights', () => {
  it('scales bars proportionally to the busiest bucket', () => {
    expect(barHeights([1, 2, 4], 100, 4)).toEqual([25, 50, 100]);
  });

  it('gives an empty bucket the minimum height instead of zero', () => {
    expect(barHeights([0, 4], 100, 4)).toEqual([4, 100]);
  });

  it('does not blow up on an all-zero or empty series', () => {
    expect(barHeights([0, 0], 100, 4)).toEqual([4, 4]);
    expect(barHeights([], 100, 4)).toEqual([]);
  });
});

function event(title: string, createdAt: number): import('../../types').ScrobbleEvent {
  return {
    id: `evt-${createdAt}`,
    state: {
      connectorId: 'generic-video',
      kind: 'movie',
      url: 'https://example.com',
      rawTitle: title,
      progress: 1,
      paused: false,
      capturedAt: createdAt,
    },
    status: 'sent',
    attempts: 1,
    delivered: {},
    createdAt,
  };
}

// Helper to get timestamps relative to now
const now = Date.now();
const dayMs = 86400 * 1000;
const weekMs = dayMs * 7;

it('uses an explicitly corrected title in the activity ranking', () => {
  const row = event('Captured title', now);
  row.corrected = true;
  row.resolved = {
    kind: 'movie',
    title: 'Corrected title',
    ids: {},
    confidence: 1,
    source: 'user',
  };
  expect(topTitles([row])).toEqual([{ title: 'Corrected title', count: 1 }]);
  expect(row.state.rawTitle).toBe('Captured title');
});

describe('weeklyCounts', () => {
  it('groups events by week and returns counts', () => {
    // Create events in the last 4 weeks (this week, 1 week ago, 2 weeks ago, 3 weeks ago)
    const events = [
      event('Movie A', now), // this week
      event('Movie B', now - weekMs), // 1 week ago
      event('Movie C', now - weekMs * 2), // 2 weeks ago
      event('Movie D', now - weekMs * 3), // 3 weeks ago
    ];

    const result = weeklyCounts(events, 4);
    expect(result).toHaveLength(4);
    // Oldest first: 3 weeks ago, 2 weeks ago, 1 week ago, this week
    expect(result[0]?.count).toBe(1); // 3 weeks ago
    expect(result[1]?.count).toBe(1); // 2 weeks ago
    expect(result[2]?.count).toBe(1); // 1 week ago
    expect(result[3]?.count).toBe(1); // this week
  });
});

describe('monthlyCounts', () => {
  it('groups events across a UTC calendar month and year boundary', () => {
    const current = Date.UTC(2027, 0, 31, 7, 27);
    const previous = Date.UTC(2026, 11, 31, 23, 59);
    vi.useFakeTimers();
    try {
      vi.setSystemTime(current);
      const events = [event('Movie A', current), event('Movie B', previous)];

      expect(monthlyCounts(events, 2)).toEqual([
        { month: '2026-12', count: 1 },
        { month: '2027-01', count: 1 },
      ]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('topTitles', () => {
  it('returns top titles sorted by count', () => {
    const base = Date.UTC(2024, 0, 1, 12, 0, 0);
    const events = [
      event('Movie A', base),
      event('Movie A', base + 1000),
      event('Movie B', base + 2000),
    ];

    const result = topTitles(events, 5);
    expect(result).toHaveLength(2);
    expect(result[0]?.title).toBe('Movie A');
    expect(result[0]?.count).toBe(2);
    expect(result[1]?.title).toBe('Movie B');
    expect(result[1]?.count).toBe(1);
  });
});

describe('dailyCounts', () => {
  it('groups events by day with color', () => {
    const events = [
      event('Movie A', now),
      event('Movie B', now - dayMs),
      event('Movie C', now - dayMs * 2),
    ];

    const result = dailyCounts(events, 3);
    expect(result).toHaveLength(3);
    // Oldest first: 2 days ago, 1 day ago, today
    expect(result[0]?.count).toBe(1);
    expect(result[0]?.fill).toBe('#ffeda0'); // count=1
    expect(result[1]?.count).toBe(1);
    expect(result[1]?.fill).toBe('#ffeda0');
    expect(result[2]?.count).toBe(1);
    expect(result[2]?.fill).toBe('#ffeda0');
  });
});

describe('comparePeriods (CS-076)', () => {
  it('returns previous count and delta for hand-computed fixtures', () => {
    // 12 vs 10: +20%
    const res1 = comparePeriods(12, 10);
    expect(res1.previousCount).toBe(10);
    expect(res1.delta).toBe(20);

    // 8 vs 10: -20%
    const res2 = comparePeriods(8, 10);
    expect(res2.previousCount).toBe(10);
    expect(res2.delta).toBe(-20);
  });

  it('reads as 0 rather than NaN when the previous period is empty', () => {
    const resEmpty = comparePeriods(5, 0);
    expect(resEmpty.previousCount).toBe(0);
    expect(resEmpty.delta).toBe(0);
    expect(Number.isNaN(resEmpty.delta)).toBe(false);

    const resBothZero = comparePeriods(0, 0);
    expect(resBothZero.previousCount).toBe(0);
    expect(resBothZero.delta).toBe(0);
    expect(Number.isNaN(resBothZero.delta)).toBe(false);
  });

  it('handles ScrobbleEvent arrays and undefined previous', () => {
    const evts1 = [event('A', now), event('B', now)];
    const evts2 = [event('C', now)];
    const res = comparePeriods(evts1, evts2);
    expect(res.previousCount).toBe(1);
    expect(res.delta).toBe(100);

    const resUndef = comparePeriods(evts1, undefined);
    expect(resUndef.previousCount).toBe(0);
    expect(resUndef.delta).toBe(0);
  });
});

describe('DEF-027 UTC calendar boundaries', () => {
  it('produces distinct consecutive month buckets at leap-year March 31', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2024-03-31T12:00:00Z'));
      const events = [
        event('January', Date.parse('2024-01-31T12:00:00Z')),
        event('February', Date.parse('2024-02-29T12:00:00Z')),
        event('March', Date.parse('2024-03-31T12:00:00Z')),
      ];
      expect(monthlyCounts(events, 3)).toEqual([
        { month: '2024-01', count: 1 },
        { month: '2024-02', count: 1 },
        { month: '2024-03', count: 1 },
      ]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('DEF-027 calendar and consumption boundaries', () => {
  it.each([
    ['2023-03-31T12:00:00Z', ['2023-01', '2023-02', '2023-03']],
    ['2024-03-31T12:00:00Z', ['2024-01', '2024-02', '2024-03']],
    ['2024-05-31T12:00:00Z', ['2024-03', '2024-04', '2024-05']],
    ['2024-01-31T12:00:00Z', ['2023-11', '2023-12', '2024-01']],
    ['2024-02-29T12:00:00Z', ['2023-12', '2024-01', '2024-02']],
    ['2023-02-28T12:00:00Z', ['2022-12', '2023-01', '2023-02']],
    ['2025-01-01T00:00:00Z', ['2024-11', '2024-12', '2025-01']],
  ])('uses consecutive UTC months at %s', (clock, keys) => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date(clock));
      const events = keys.map((key) => event(key, Date.parse(key + '-01T12:00:00Z')));
      expect(monthlyCounts(events, 3)).toEqual(keys.map((month) => ({ month, count: 1 })));
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ['2024-03-11T00:30:00Z', '2024-03-11'],
    ['2024-11-04T00:30:00Z', '2024-11-04'],
    ['2024-12-30T00:30:00Z', '2024-12-30'],
  ])('uses a UTC Monday week boundary at %s regardless of host timezone', (clock, key) => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date(clock));
      expect(weeklyCounts([event('watch', Date.parse(clock))], 1)).toEqual([
        { weekStart: key, count: 1 },
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ['2024-03-11T12:00:00Z', ['2024-03-09', '2024-03-10', '2024-03-11']],
    ['2024-11-04T12:00:00Z', ['2024-11-02', '2024-11-03', '2024-11-04']],
    ['2025-01-01T12:00:00Z', ['2024-12-30', '2024-12-31', '2025-01-01']],
  ])('preserves consecutive UTC calendar days for streak inputs at %s', (clock, dates) => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date(clock));
      const events = dates.map((day) => event(day, Date.parse(day + 'T00:30:00Z')));
      expect(dailyCounts(events, 3).map(({ date, count }) => ({ date, count }))).toEqual(
        dates.map((date) => ({ date, count: 1 })),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('excludes cancelled and unresolved confirmation rows but counts completed local history', () => {
    const at = Date.now();
    const complete = {
      ...event('local', at),
      status: 'pending' as const,
      resolutionPending: false,
    };
    const cancelled = {
      ...event('cancelled', at),
      status: 'failed' as const,
      lastError: CANCELLED_ERROR,
    };
    const review = { ...event('review', at), status: 'needs-confirmation' as const };
    expect(topTitles([complete, cancelled, review])).toEqual([{ title: 'local', count: 1 }]);
  });
});

describe('DEF-027 offset date-only streak inputs', () => {
  it('counts distinct UTC dates across opposing timezone offsets and duplicate activity', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2024-11-04T12:00:00Z'));
      const events = [
        event('east', Date.parse('2024-11-03T00:15:00+05:30')),
        event('west', Date.parse('2024-11-02T23:50:00-04:00')),
        event('duplicate date', Date.parse('2024-11-03T23:00:00+00:00')),
        event('next', Date.parse('2024-11-03T23:50:00-05:00')),
      ];
      expect(dailyCounts(events, 3).map(({ date, count }) => ({ date, count }))).toEqual([
        { date: '2024-11-02', count: 1 },
        { date: '2024-11-03', count: 2 },
        { date: '2024-11-04', count: 1 },
      ]);
    } finally {
      vi.useRealTimers();
    }
  });
});
