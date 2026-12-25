import { describe, expect, it } from 'vitest';
import { matchesHistory, type HistoryFilters } from './history-filters';
import type { ScrobbleEvent } from '../types';

function event(overrides: Partial<ScrobbleEvent> = {}): ScrobbleEvent {
  return {
    id: 'event-1',
    state: {
      connectorId: 'generic-video',
      kind: 'movie',
      url: 'https://fixture.example/watch/1',
      rawTitle: 'Haru no Umebi',
      progress: 1,
      paused: false,
      capturedAt: 0,
    },
    status: 'sent',
    attempts: 1,
    delivered: {},
    createdAt: Date.UTC(2026, 11, 1, 12, 0, 0),
    ...overrides,
  };
}

describe('matchesHistory', () => {
  it('matches the query against the raw, resolved and reviewed titles', () => {
    expect(matchesHistory(event(), { query: 'umebi' })).toBe(true);
    expect(matchesHistory(event(), { query: '  HARU NO  ' })).toBe(true);
    expect(
      matchesHistory(
        event({
          resolved: {
            kind: 'movie',
            title: 'Spring Days',
            ids: {},
            confidence: 1,
            source: 'search',
          },
        }),
        {
          query: 'spring days',
        },
      ),
    ).toBe(true);
    expect(matchesHistory(event({ reviewTitle: 'User typed title' }), { query: 'typed' })).toBe(
      true,
    );
    expect(matchesHistory(event(), { query: 'nothing matches this' })).toBe(false);
  });

  it('matches the query against the author or artist byline', () => {
    const row = event({ state: { ...event().state, creator: 'Aoi Umebi' } });
    expect(matchesHistory(row, { query: 'aoi' })).toBe(true);
    expect(matchesHistory(row, { query: 'AOI UMEBI' })).toBe(true);
    // A byline match must not leak into rows without that creator.
    expect(matchesHistory(event(), { query: 'aoi' })).toBe(false);
  });

  it('keeps whitespace-only and missing queries permissive', () => {
    expect(matchesHistory(event(), {})).toBe(true);
    expect(matchesHistory(event(), { query: '   ' })).toBe(true);
  });

  it('filters by source hostname and connector id', () => {
    expect(matchesHistory(event(), { source: 'fixture.example' })).toBe(true);
    expect(matchesHistory(event(), { source: 'FIXTURE.example' })).toBe(true);
    expect(matchesHistory(event(), { source: 'generic-video' })).toBe(true);
    expect(matchesHistory(event(), { source: 'other-host' })).toBe(false);
    expect(
      matchesHistory(event({ state: { ...event().state, url: 'not a url' } }), {
        source: 'generic-video',
      }),
    ).toBe(true);
  });

  it('treats a user cancel as void and excludes it from other statuses', () => {
    const cancelled = event({ status: 'failed', lastError: 'Cancelled by user' });
    expect(matchesHistory(cancelled, { status: 'void' })).toBe(true);
    expect(matchesHistory(cancelled, { status: 'failed' })).toBe(false);
    expect(matchesHistory(cancelled, { status: 'sent' })).toBe(false);
    const plainFailure = event({ status: 'failed', lastError: 'Network unreachable' });
    expect(matchesHistory(plainFailure, { status: 'void' })).toBe(false);
    expect(matchesHistory(plainFailure, { status: 'failed' })).toBe(true);
  });

  it('separates started-only rows from completed ones', () => {
    const started = event({ startedOnly: true, status: 'pending' });
    expect(matchesHistory(started, { status: 'started' })).toBe(true);
    expect(matchesHistory(started, { status: 'completed' })).toBe(false);
    expect(matchesHistory(event(), { status: 'started' })).toBe(false);
    expect(matchesHistory(event(), { status: 'completed' })).toBe(true);
  });

  it('filters by media kind and capture date window', () => {
    expect(matchesHistory(event(), { kind: 'manga' })).toBe(false);
    expect(matchesHistory(event(), { kind: 'movie' })).toBe(true);
    expect(matchesHistory(event(), { since: Date.UTC(2026, 11, 2) })).toBe(false);
    expect(matchesHistory(event(), { since: Date.UTC(2026, 11, 1, 11, 0, 0) })).toBe(true);
    expect(matchesHistory(event(), { until: Date.UTC(2026, 11, 1, 13, 0, 0) })).toBe(true);
    expect(matchesHistory(event(), { until: Date.UTC(2026, 11, 1, 11, 0, 0) })).toBe(false);
  });

  it('combines filters conjunctively', () => {
    const filters: HistoryFilters = { query: 'haru', kind: 'movie', status: 'sent' };
    expect(matchesHistory(event(), filters)).toBe(true);
    expect(matchesHistory(event(), { ...filters, status: 'failed' })).toBe(false);
  });
});
