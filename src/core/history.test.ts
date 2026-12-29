import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScrobbleEvent } from '../types';
import { cancelEvent } from './queue';

const { store } = vi.hoisted(() => ({
  store: new Map<string, unknown>(),
}));

vi.mock('wxt/browser', async () => ({
  browser: {
    storage: (await import('../test/fake-storage')).fakeStorage(store),
  },
}));

import {
  HISTORY_LIMIT,
  appendHistory,
  clearHistory,
  continueItems,
  correctHistoryEntry,
  correctLocalMetadata,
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

  it('deduplicates by id so re-scrobbling the same item on the same day never creates duplicate keys', async () => {
    const first = { ...event('Same'), id: 'dup-1', status: 'pending' as const };
    const updated = { ...first, status: 'queued' as const };
    await appendHistory(first);
    await appendHistory(updated);
    const stored = store.get('history') as ScrobbleEvent[];
    expect(stored).toHaveLength(1);
    expect(stored[0]?.status).toBe('queued');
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

describe('correctHistoryEntry (CS-077)', () => {
  it('corrects episode 3 to 4 on an undelivered scrobble, preserves id, and queues for delivery', async () => {
    const raw = event('Show X');
    raw.state.season = 1;
    raw.state.episode = 3;
    raw.status = 'failed';
    store.set('history', [raw]);
    store.set('queue', [raw]);

    const corrected = await correctHistoryEntry(raw.id, { episode: 4 });
    expect(corrected).not.toBeNull();
    expect(corrected?.state.episode).toBe(4);
    expect(corrected?.status).toBe('queued');
    expect(corrected?.id).toBe(raw.id);

    // History contains exactly one entry with the new episode
    const hist = store.get('history') as ScrobbleEvent[];
    expect(hist).toHaveLength(1);
    expect(hist[0]?.state.episode).toBe(4);
    expect(hist[0]?.id).toBe(corrected?.id);

    // Queue has the corrected event
    const q = store.get('queue') as ScrobbleEvent[];
    expect(q).toHaveLength(1);
    expect(q[0]?.id).toBe(corrected?.id);

    // A one-off correction never changes the position of future occurrences.
    expect(store.get('alias:correction:show x')).toBeUndefined();
  });

  it('marks already-delivered scrobble as corrected without re-queueing', async () => {
    const raw = event('Show Y');
    raw.state.episode = 2;
    raw.status = 'sent';
    raw.delivered = { trakt: 'ok' };
    store.set('history', [raw]);
    store.set('queue', []);

    const corrected = await correctHistoryEntry(raw.id, { episode: 3 });
    expect(corrected?.state.episode).toBe(3);
    expect(corrected?.status).toBe('sent');
    expect(corrected?.id).toBe(raw.id);
    expect(corrected?.corrected).toBe(true);

    const q = store.get('queue') as ScrobbleEvent[];
    expect(q).toHaveLength(0);

    const hist = store.get('history') as ScrobbleEvent[];
    expect(hist).toHaveLength(1);
    expect(hist[0]?.corrected).toBe(true);
  });
});

describe('DEF-028 history deletion and stale undo', () => {
  it('rejects stale undo and correction after deletion without resurrecting history', async () => {
    const raw = { ...event('Deleted occurrence'), status: 'queued' as const };
    const other = event('Unrelated occurrence');
    store.set('history', [raw, other]);
    store.set('queue', [raw]);
    await deleteHistoryEntry(raw.id);
    expect(await cancelEvent(raw.id)).toBe(false);
    expect(await correctHistoryEntry(raw.id, { episode: 9 })).toBeNull();
    expect(store.get('history')).toEqual([other]);
    expect(store.get('queue')).toEqual([]);
  });
});

describe('local-only metadata correction', () => {
  it('corrects a local title and kind without modifying raw evidence or creating a delivery', async () => {
    const raw = { ...event('Wrong raw title'), status: 'pending' as const };
    store.set('history', [raw]);
    const corrected = await correctLocalMetadata(raw.id, { title: 'Right title', kind: 'anime' });
    expect(corrected?.state.rawTitle).toBe('Wrong raw title');
    expect(corrected?.state.kind).toBe('anime');
    expect(corrected?.resolved).toMatchObject({ title: 'Right title', ids: {}, source: 'user' });
    expect(filterHistory([corrected!], 'Right title')).toHaveLength(1);
    expect(store.get('queue')).toBeUndefined();
  });

  it('never rewrites delivered, queued or still resolving metadata', async () => {
    const sent = event('Sent');
    const pending = { ...event('Resolving'), status: 'pending' as const, resolutionPending: true };
    const local = { ...event('Queued'), status: 'pending' as const };
    store.set('history', [sent, pending, local]);
    store.set('queue', [local]);
    for (const row of [sent, pending, local]) {
      expect(await correctLocalMetadata(row.id, { title: 'New', kind: 'show' })).toBeNull();
    }
  });
});

describe('continue watching and reading', () => {
  it('holds all link slots for safe, usable sources rather than inaccessible legacy starts', () => {
    const started = (id: string, url: string, createdAt: number): ScrobbleEvent => ({
      ...event(id),
      id,
      createdAt,
      status: 'pending',
      startedOnly: true,
      state: { ...event(id).state, url },
    });
    const safe = started('continue-here', 'https://example.test/resume', 1);
    const unavailable = Array.from({ length: 12 }, (_, i) =>
      started('old-local-' + i, 'blob:https://example.test/' + i, 10 + i),
    );
    const userinfo = started('private-source', 'https://user:private@example.test/', 30);
    expect(continueItems([...unavailable, userinfo])).toEqual([]);
    expect(continueItems([...unavailable, userinfo, safe])).toEqual([safe]);
    expect(continueItems([safe], 0)).toEqual([]);
  });

  it('keeps the latest unfinished source and suppresses an older completed or cancelled unit', () => {
    const item = (id: string, createdAt: number, startedOnly: boolean): ScrobbleEvent => ({
      ...event('Same title'),
      id,
      createdAt,
      startedOnly,
      status: startedOnly ? 'pending' : 'sent',
      state: {
        ...event('Same title').state,
        connectorId: 'youtube',
        url: 'https://www.youtube.com/watch?v=a',
        capturedAt: createdAt,
      },
    });
    const old = item('old', 1, true);
    const latest = item('latest', 2, true);
    const finished = item('completed', 3, false);
    const other = item('other', 4, true);
    other.state.url = 'https://www.youtube.com/watch?v=b';
    expect(continueItems([old, latest, other]).map((row) => row.id)).toEqual(['other', 'latest']);
    expect(continueItems([old, latest, finished, other]).map((row) => row.id)).toEqual(['other']);
    expect(
      continueItems([old, { ...latest, status: 'failed', lastError: 'Cancelled by user' }]),
    ).toEqual([]);
  });
});
