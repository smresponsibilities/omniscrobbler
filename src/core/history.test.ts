import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScrobbleEvent } from '../types';

const { store } = vi.hoisted(() => ({
  store: new Map<string, unknown>(),
}));

vi.mock('wxt/browser', () => ({
  browser: {
    storage: {
      local: {
        async get(key: string) {
          return store.has(key) ? { [key]: store.get(key) } : {};
        },
        async set(entries: Record<string, unknown>) {
          for (const [key, value] of Object.entries(entries)) {
            store.set(key, value);
          }
        },
        async remove(key: string) {
          store.delete(key);
        },
      },
    },
  },
}));

import {
  HISTORY_LIMIT,
  appendHistory,
  clearHistory,
  deleteHistoryEntry,
  filterHistory,
  filterHistoryByPeriod,
  newestFirst,
} from './history';

let nextId = 0;

function event(title: string): ScrobbleEvent {
  nextId += 1;
  return {
    id: `id-${nextId}`,
    state: {
      connectorId: 'generic-video',
      kind: 'movie',
      url: 'https://example.com',
      rawTitle: title,
      progress: 1,
      paused: false,
      capturedAt: nextId,
    },
    status: 'sent',
    attempts: 1,
    delivered: {},
    createdAt: nextId,
  };
}

beforeEach(() => store.clear());

describe('filterHistory', () => {
  it('matches case-insensitively on the title', () => {
    const events = [event('Dune'), event('the ROOM'), event('Arrival')];
    expect(filterHistory(events, 'room')).toEqual([events[1]]);
    expect(filterHistory(events, '')).toHaveLength(3);
  });
});

describe('filterHistoryByPeriod (CS-076)', () => {
  it('filters events between since and until epoch timestamps inclusive', () => {
    const e1 = { ...event('E1'), createdAt: 1000 };
    const e2 = { ...event('E2'), createdAt: 2000 };
    const e3 = { ...event('E3'), createdAt: 3000 };
    const list = [e1, e2, e3];

    expect(filterHistoryByPeriod(list, { since: 1500, until: 2500 })).toEqual([e2]);
    expect(filterHistoryByPeriod(list, { since: 2000 })).toEqual([e2, e3]);
    expect(filterHistoryByPeriod(list, { until: 2000 })).toEqual([e1, e2]);
    expect(filterHistoryByPeriod(list, {})).toEqual(list);
    expect(filterHistoryByPeriod(list, { since: 4000 })).toEqual([]);
  });
});

describe('newestFirst', () => {
  it('orders by createdAt descending without touching the input', () => {
    const older = event('Older');
    const newer = event('Newer');
    const input = [older, newer];
    expect(newestFirst(input)).toEqual([newer, older]);
    expect(input).toEqual([older, newer]);
  });

  it('caps the result at the limit', () => {
    const events = [event('A'), event('B'), event('C')];
    expect(newestFirst(events, 2)).toEqual([events[2], events[1]]);
  });

  it('handles an empty history and a zero limit', () => {
    expect(newestFirst([])).toEqual([]);
    expect(newestFirst([event('A')], 0)).toEqual([]);
  });
});

describe('deleteHistoryEntry', () => {
  it('removes exactly the entry with that id and keeps the rest', async () => {
    const a = event('A');
    const b = event('B');
    store.set('history', [a, b]);
    await deleteHistoryEntry(b.id);
    expect(store.get('history')).toEqual([a]);
  });

  it('leaves an empty array rather than removing the key', async () => {
    const only = event('Only');
    store.set('history', [only]);
    await deleteHistoryEntry(only.id);
    expect(store.has('history')).toBe(true);
    expect(store.get('history')).toEqual([]);
  });

  it('is safe to call when history does not exist yet', async () => {
    await expect(deleteHistoryEntry('nope')).resolves.toBeUndefined();
  });
});

describe('appendHistory', () => {
  it('appends in order and creates the key when it is missing', async () => {
    const a = event('A');
    const b = event('B');
    await appendHistory(a);
    await appendHistory(b);
    expect(store.get('history')).toEqual([a, b]);
  });

  it('drops the oldest entries once the store is at its cap', async () => {
    // A full store plus one: the new event is kept and the head is dropped, so the log
    // stays bounded without ever losing the scrobble that was just recorded.
    const full = Array.from({ length: HISTORY_LIMIT }, (_, index) => event(`Old ${index}`));
    store.set('history', full);
    const newest = event('Newest');
    await appendHistory(newest);
    const stored = store.get('history') as ScrobbleEvent[];
    expect(stored).toHaveLength(HISTORY_LIMIT);
    expect(stored[stored.length - 1]).toEqual(newest);
    expect(stored[0]).toEqual(full[1]);
  });
});

describe('clearHistory', () => {
  it('empties the store into a valid empty state', async () => {
    store.set('history', [event('A')]);
    await clearHistory();
    expect(store.has('history')).toBe(true);
    expect(store.get('history')).toEqual([]);
  });
});
