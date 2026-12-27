import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Backend, MediaState, ResolvedMedia, ScrobbleEvent } from '../types';
import { handleHeartbeat, resumePendingCaptures } from './messages';
import { step, trackHeartbeat } from './tracker';
import { cancelEvent, isCancelledEvent } from './queue';
import { deleteHistoryEntry } from './history';

const { store, fault } = vi.hoisted(() => ({
  store: new Map<string, unknown>(),
  fault: { history: false, sessionAfterCapture: false },
}));

vi.mock('wxt/browser', async () => ({
  browser: {
    storage: (await import('../test/fake-storage')).fakeStorage(store, {
      beforeSet: (entries) => {
        if (fault.history && 'history' in entries) throw new Error('fixture history failure');
        if (fault.sessionAfterCapture && 'sessions' in entries && store.has('history')) {
          throw new Error('fixture worker died after history commit');
        }
      },
    }),
  },
}));

const NOW = Date.UTC(2026, 11, 4);
let clock = NOW;

function beat(title: string, progress: number, overrides: Partial<MediaState> = {}): MediaState {
  clock += 10_000;
  return {
    connectorId: 'fixture',
    kind: 'movie',
    rawTitle: title,
    url: 'https://example.com/' + encodeURIComponent(title),
    progress,
    position: progress * 100,
    duration: 100,
    paused: false,
    capturedAt: clock,
    ...overrides,
  };
}

function history(): ScrobbleEvent[] {
  return (store.get('history') as ScrobbleEvent[] | undefined) ?? [];
}

const candidate: ResolvedMedia = {
  kind: 'movie',
  title: 'Fixture Film',
  ids: { tmdb: 42, imdb: 'tt0000042' },
  source: 'search',
  confidence: 1,
};

function backend(search: Backend['search']): Backend {
  return {
    id: 'trakt',
    supports: ['movie'],
    isConnected: async () => true,
    connect: async () => {},
    disconnect: async () => {},
    search,
    scrobble: async () => {},
  };
}

async function watch(title: string, tabId: number, candidates: Backend[] = []) {
  const context = { tabId, candidates };
  for (let i = 1; i <= 9; i++) {
    await handleHeartbeat(beat(title, i / 10), context);
  }
}

beforeEach(() => {
  store.clear();
  fault.history = false;
  fault.sessionAfterCapture = false;
  clock = NOW;
});

describe('DEF-014 durable occurrence capture', () => {
  it('keeps concurrent same-origin tabs independent', async () => {
    const a = { tabId: 11, candidates: [] };
    const b = { tabId: 12, candidates: [] };
    for (let i = 1; i <= 9; i++) {
      const state = beat('Fixture Film', i / 10);
      await Promise.all([handleHeartbeat(state, a), handleHeartbeat({ ...state }, b)]);
    }
    const rows = history();
    expect(rows).toHaveLength(2);
    expect(new Set(rows.map((row) => row.id)).size).toBe(2);
    expect(Object.keys(store.get('sessions') ?? {})).toHaveLength(2);
  });

  it('uses distinct UUIDv7 occurrence IDs for a same-day rewatch', async () => {
    await watch('Fixture Film', 11);
    const context = { tabId: 11, candidates: [] };
    await handleHeartbeat(beat('Intermission', 0.1), context);
    await watch('Fixture Film', 11);
    const rows = history().filter((row) => row.state.rawTitle === 'Fixture Film');
    expect(rows).toHaveLength(2);
    expect(new Set(rows.map((row) => row.id)).size).toBe(2);
    for (const row of rows) {
      expect(row.id).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
      );
    }
  });

  it('does not count an instant scrub to the end as observed playback', () => {
    const first = step(undefined, beat('Fixture Film', 0.01));
    const last = step(first.session ?? undefined, beat('Fixture Film', 0.999));
    expect(last.event).toBeNull();
  });

  it('does not complete a briefly opened chapter on forward navigation', () => {
    const first = beat('Fixture Novel', 0.2, { kind: 'novel', chapter: 1 });
    const next = beat('Fixture Novel', 0.1, {
      kind: 'novel',
      chapter: 2,
      capturedAt: first.capturedAt + 2000,
    });
    expect(step(step(undefined, first).session ?? undefined, next).event).toBeNull();
  });

  it('persists pending history before the first resolver request', async () => {
    let atSearch: ScrobbleEvent[] = [];
    const search = vi.fn(async () => {
      atSearch = structuredClone(history());
      return [candidate];
    });
    await watch('Fixture Film', 11, [backend(search)]);
    expect(search).toHaveBeenCalledTimes(1);
    expect(atSearch).toHaveLength(1);
    expect(atSearch[0]?.status).toBe('pending');
    expect(history()[0]?.id).toBe(atSearch[0]?.id);
  });

  it('can record completion again after an interrupted history write', async () => {
    const deps = { tabId: 11, candidates: [] };
    for (let i = 1; i < 8; i++) {
      await handleHeartbeat(beat('Fixture Film', i / 10), deps);
    }
    fault.history = true;
    try {
      await expect(handleHeartbeat(beat('Fixture Film', 0.85), deps)).rejects.toThrow();
    } finally {
      fault.history = false;
    }
    await handleHeartbeat(beat('Fixture Film', 0.95), deps);
    expect(history()).toHaveLength(1);
  });

  it('does not enqueue a resolved alias without a supporting destination', async () => {
    store.set('alias:fixture film', { ...candidate, source: 'user' });
    await watch('Fixture Film', 11);
    expect(history()).toHaveLength(1);
    expect(store.get('queue') ?? []).toEqual([]);
  });
});

async function crashAfterHistory(): Promise<ScrobbleEvent> {
  for (let i = 1; i < 8; i++) {
    await trackHeartbeat(beat('Fixture Film', i / 10), 11);
  }
  fault.sessionAfterCapture = true;
  try {
    await expect(trackHeartbeat(beat('Fixture Film', 0.85), 11)).rejects.toThrow(
      'fixture worker died after history commit',
    );
  } finally {
    fault.sessionAfterCapture = false;
  }
  expect(history()).toHaveLength(1);
  expect(history()[0]).toMatchObject({ status: 'pending', resolutionPending: true });
  expect(store.has('queue')).toBe(false);
  return history()[0]!;
}

describe('DEF-014 pending capture restart boundaries', () => {
  it('preserves completed local History without a lookup or queue when source access is revoked', async () => {
    const captured = await crashAfterHistory();
    const search = vi.fn(async () => [candidate]);
    const scope = vi.fn(async () => false);
    const deps = { candidates: [backend(search)] };
    await resumePendingCaptures(scope, deps);
    expect(scope).toHaveBeenCalledWith(captured.state.url);
    expect(history()).toEqual([{ ...captured, resolutionPending: false, destinationIds: [] }]);
    expect(store.get('queue') ?? []).toEqual([]);
    expect(search).not.toHaveBeenCalled();
    scope.mockResolvedValue(true);
    await resumePendingCaptures(scope, deps);
    expect(search).not.toHaveBeenCalled();
    expect(store.get('queue') ?? []).toEqual([]);
  });

  it('does not create a new delivery job if site access goes away during a recovery lookup', async () => {
    const captured = await crashAfterHistory();
    let granted = true;
    const search = vi.fn(async () => {
      granted = false;
      return [candidate];
    });
    await resumePendingCaptures(async () => granted, { candidates: [backend(search)] });
    expect(search).toHaveBeenCalledOnce();
    expect(history()).toEqual([{ ...captured, resolutionPending: false, destinationIds: [] }]);
    expect(store.get('queue') ?? []).toEqual([]);
  });

  it.each(['route', 'source', 'delete', 'no-retarget'] as const)(
    'stops catalog fan-out and discards late metadata after an in-flight %s change',
    async (changed) => {
      const captured = await crashAfterHistory();
      let authorized = true;
      const first = vi.fn<Backend['search']>(async () => {
        if (changed === 'route' || changed === 'no-retarget') {
          store.set('site-policy:v1', [
            {
              origin: new URL(captured.state.url).origin,
              destinations: changed === 'route' ? [] : ['simkl'],
            },
          ]);
        } else if (changed === 'source') {
          authorized = false;
        } else {
          await deleteHistoryEntry(captured.id);
        }
        return [candidate];
      });
      const second = vi.fn<Backend['search']>(async () => [candidate]);
      await resumePendingCaptures(async () => authorized, {
        candidates: [backend(first), { ...backend(second), id: 'simkl' }],
      });
      expect(first).toHaveBeenCalledOnce();
      expect(second).not.toHaveBeenCalled();
      expect(store.get('queue') ?? []).toEqual([]);
      expect(history()).toEqual(
        changed === 'delete' ? [] : [{ ...captured, resolutionPending: false, destinationIds: [] }],
      );
      expect(store.get('resolveCache') ?? {}).toEqual({});
    },
  );

  it('recovers a persisted capture once across two concurrent sweeps and another heartbeat', async () => {
    const captured = await crashAfterHistory();
    const search = vi.fn(async () => [candidate]);
    const deps = { tabId: 11, candidates: [backend(search)] };
    await Promise.all([
      resumePendingCaptures(async () => true, deps),
      resumePendingCaptures(async () => true, deps),
    ]);
    await handleHeartbeat(beat('Fixture Film', 0.95), deps);
    await resumePendingCaptures(async () => true, deps);
    expect(search).toHaveBeenCalledTimes(1);
    expect(store.get('queue')).toEqual([
      expect.objectContaining({ id: captured.id, status: 'queued', resolutionPending: false }),
    ]);
    expect(history()).toEqual([
      expect.objectContaining({ id: captured.id, status: 'queued', resolutionPending: false }),
    ]);
  });

  it.each(['cancel', 'delete'] as const)(
    'never resurrects a capture after %s before the sweep',
    async (action) => {
      const captured = await crashAfterHistory();
      if (action === 'cancel') {
        expect(await cancelEvent(captured.id)).toBe(true);
      } else {
        await deleteHistoryEntry(captured.id);
      }
      const search = vi.fn(async () => [candidate]);
      const deps = { tabId: 11, candidates: [backend(search)] };
      await Promise.all([
        resumePendingCaptures(async () => true, deps),
        resumePendingCaptures(async () => true, deps),
      ]);
      await handleHeartbeat(beat('Fixture Film', 0.95), deps);
      expect(search).not.toHaveBeenCalled();
      expect(store.get('queue') ?? []).toEqual([]);
      if (action === 'cancel') {
        expect(history()).toHaveLength(1);
        expect(isCancelledEvent(history()[0]!)).toBe(true);
      } else {
        expect(history()).toEqual([]);
      }
    },
  );

  it.each(['cancel', 'delete'] as const)(
    'does not enqueue a capture after %s during an outstanding search',
    async (action) => {
      const captured = await crashAfterHistory();
      const search = vi.fn(async () => {
        if (action === 'cancel') await cancelEvent(captured.id);
        else await deleteHistoryEntry(captured.id);
        return [candidate];
      });
      await resumePendingCaptures(async () => true, { candidates: [backend(search)] });
      expect(search).toHaveBeenCalledTimes(1);
      expect(store.get('queue') ?? []).toEqual([]);
      if (action === 'cancel') {
        expect(history()).toHaveLength(1);
        expect(isCancelledEvent(history()[0]!)).toBe(true);
      } else {
        expect(history()).toEqual([]);
      }
    },
  );

  it('ignores old local-only rows and non-pending statuses even with a stale recovery marker', async () => {
    const captured = await crashAfterHistory();
    store.set('history', [
      { ...captured, id: 'legacy-local', resolutionPending: undefined },
      ...(['queued', 'sent', 'failed', 'needs-confirmation'] as const).map((status) => ({
        ...captured,
        id: status,
        status,
      })),
    ]);
    const search = vi.fn(async () => [candidate]);
    await resumePendingCaptures(async () => true, { candidates: [backend(search)] });
    expect(search).not.toHaveBeenCalled();
    expect(store.get('queue') ?? []).toEqual([]);
    expect(history()).toHaveLength(5);
  });
});
