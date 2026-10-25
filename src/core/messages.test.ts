import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Backend, MediaKind, MediaState, ResolvedMedia, ScrobbleEvent } from '../types';

const { store } = vi.hoisted(() => ({
  store: new Map<string, unknown>(),
}));

vi.mock('wxt/browser', () => ({
  browser: {
    storage: {
      local: {
        async get(key: string | string[]) {
          if (Array.isArray(key)) {
            const out: Record<string, unknown> = {};
            for (const k of key) {
              if (store.has(k)) out[k] = store.get(k);
            }
            return out;
          }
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

import { handleHeartbeat } from './messages';

/** A connected backend whose search returns a scripted candidate list. */
function fakeBackend(
  results: ResolvedMedia[],
  supports: MediaKind[] = ['movie', 'show', 'anime', 'manga', 'novel'],
): Backend {
  return {
    id: 'fake',
    supports,
    isConnected: () => Promise.resolve(true),
    connect: () => Promise.resolve(),
    disconnect: () => Promise.resolve(),
    search: () => Promise.resolve(results),
    scrobble: () => Promise.resolve(),
  };
}

const CANDIDATE: ResolvedMedia = {
  kind: 'movie',
  title: 'Some Movie',
  ids: { tmdb: 42 },
  confidence: 1,
  source: 'search',
};

let clock = 0;

function beat(overrides: Partial<MediaState> = {}): MediaState {
  clock += 10_000;
  return {
    connectorId: 'generic-video',
    kind: 'movie',
    url: 'https://example.com/watch',
    rawTitle: 'Some Movie',
    progress: 0.1,
    paused: false,
    duration: 1200,
    capturedAt: clock,
    ...overrides,
  };
}

async function history(): Promise<ScrobbleEvent[]> {
  return (store.get('history') as ScrobbleEvent[] | undefined) ?? [];
}

beforeEach(() => {
  store.clear();
});

describe('handleHeartbeat', () => {
  it('opens a session and records nothing before the threshold', async () => {
    expect(await handleHeartbeat(beat())).toEqual([]);
    await handleHeartbeat(beat({ progress: 0.5 }));
    expect(await history()).toEqual([]);
  });

  it('appends exactly one event to history at the scrobble threshold', async () => {
    await handleHeartbeat(beat({ progress: 0.5 }));
    const events = await handleHeartbeat(beat({ progress: 0.85 }));
    expect(events).toHaveLength(1);
    expect(events[0]?.status).toBe('pending');
    expect((await history()).map((e) => e.id)).toEqual([events[0]?.id]);
    // further beats on the same session never duplicate it
    await handleHeartbeat(beat({ progress: 0.9 }));
    expect(await history()).toHaveLength(1);
  });

  it('resumes the persisted session after a worker restart', async () => {
    // First worker life: watch halfway.
    await handleHeartbeat(beat({ progress: 0.4 }));
    // Worker dies; module state is gone, but the session lives in storage.
    vi.resetModules();
    const resumed = await import('./messages');
    const events = await resumed.handleHeartbeat(beat({ progress: 0.9 }));
    expect(events).toHaveLength(1);
    expect(await history()).toHaveLength(1);
  });

  it('drops a paused heartbeat from a different tab instead of deleting its session', async () => {
    await handleHeartbeat(beat({ progress: 0.4 }));
    const pausedOtherTab = beat({
      url: 'https://other.com/watch',
      rawTitle: 'Other Thing',
      paused: true,
      progress: 0.7,
    });
    expect(await handleHeartbeat(pausedOtherTab)).toEqual([]);
    // The original session is untouched: finishing it still scrobbles once.
    const events = await handleHeartbeat(beat({ progress: 0.85 }));
    expect(events).toHaveLength(1);
    expect(events[0]?.state.rawTitle).toBe('Some Movie');
  });

  it('lets a playing heartbeat from another tab take over the session', async () => {
    await handleHeartbeat(beat({ progress: 0.4 }));
    const otherTab = beat({
      url: 'https://other.com/watch',
      rawTitle: 'Other Thing',
      progress: 0.3,
    });
    expect(await handleHeartbeat(otherTab)).toEqual([]);
    const events = await handleHeartbeat(
      beat({ url: 'https://other.com/watch', rawTitle: 'Other Thing', progress: 0.85 }),
    );
    expect(events).toHaveLength(1);
    expect(events[0]?.state.rawTitle).toBe('Other Thing');
  });
});

describe('handleHeartbeat blocklist', () => {
  it('records nothing at all for a blocked title', async () => {
    store.set('settings', { blocklist: { titles: ['Some Movie'], sites: [] } });
    expect(await handleHeartbeat(beat({ progress: 0.5 }))).toEqual([]);
    expect(await handleHeartbeat(beat({ progress: 0.95 }))).toEqual([]);
    expect(await history()).toEqual([]);
    expect(store.get('queue')).toBeUndefined();
    // The blocked beat never opened a session either.
    expect(store.get('session')).toBeUndefined();
  });

  it('records nothing at all for a blocked site', async () => {
    store.set('settings', { blocklist: { titles: [], sites: ['*://*.example.com/*'] } });
    expect(await handleHeartbeat(beat({ progress: 0.95 }))).toEqual([]);
    expect(await history()).toEqual([]);
  });
});

describe('handleHeartbeat delivery wiring', () => {
  it('resolves a scrobble against a connected backend, then queues it', async () => {
    const candidates = [fakeBackend([CANDIDATE])];
    await handleHeartbeat(beat({ progress: 0.5 }), { candidates });
    const events = await handleHeartbeat(beat({ progress: 0.85 }), { candidates });

    expect(events).toHaveLength(1);
    expect(events[0]?.status).toBe('queued');
    expect(events[0]?.resolved?.title).toBe('Some Movie');
    // The local log keeps the entry…
    expect((await history()).map((entry) => entry.status)).toEqual(['queued']);
    // …and the durable queue holds the same event, ready for a drain.
    const queue = (store.get('queue') as ScrobbleEvent[] | undefined) ?? [];
    expect(queue.map((entry) => entry.id)).toEqual([events[0]?.id]);
  });

  it('keeps the local log entry and queues nothing when no backend can name the title', async () => {
    await handleHeartbeat(beat({ progress: 0.5 }));
    const events = await handleHeartbeat(beat({ progress: 0.85 }));
    expect(events[0]?.status).toBe('pending');
    expect((await history()).map((entry) => entry.status)).toEqual(['pending']);
    expect(store.get('queue')).toBeUndefined();
  });

  it('holds a low-confidence title for confirmation instead of sending it', async () => {
    const candidates = [fakeBackend([{ ...CANDIDATE, title: 'Something Unrelated Entirely' }])];
    await handleHeartbeat(beat({ progress: 0.5 }), { candidates });
    await handleHeartbeat(beat({ progress: 0.85 }), { candidates });
    expect((await history()).map((entry) => entry.status)).toEqual(['needs-confirmation']);
    expect(store.get('queue')).toBeUndefined();
  });

  it('delivers an unresolved event to a destination that needs no ids', async () => {
    // The webhook is the only backend a self-hoster may have; it takes the event as it stands,
    // so a title no search could name is still delivered instead of being held forever.
    const webhook: Backend = { ...fakeBackend([]), id: 'webhook', needsResolution: false };
    await handleHeartbeat(beat({ progress: 0.5 }), { candidates: [webhook] });
    const events = await handleHeartbeat(beat({ progress: 0.85 }), { candidates: [webhook] });
    expect(events[0]?.status).toBe('queued');
    expect(events[0]?.resolved).toBeUndefined();
    const queue = (store.get('queue') as ScrobbleEvent[] | undefined) ?? [];
    expect(queue.map((entry) => entry.id)).toEqual([events[0]?.id]);
  });

  it('never records a raw title the user already discarded as not media', async () => {
    store.set('not-media:some movie', true);
    const candidates = [fakeBackend([CANDIDATE])];
    await handleHeartbeat(beat({ progress: 0.5 }), { candidates });
    expect(await handleHeartbeat(beat({ progress: 0.85 }), { candidates })).toEqual([]);
    expect(await history()).toEqual([]);
    expect(store.get('queue')).toBeUndefined();
  });
});
