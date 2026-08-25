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

import { clearHistory, deleteHistoryEntry, filterHistory } from './history';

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

describe('clearHistory', () => {
  it('empties the store into a valid empty state', async () => {
    store.set('history', [event('A')]);
    await clearHistory();
    expect(store.has('history')).toBe(true);
    expect(store.get('history')).toEqual([]);
  });
});
