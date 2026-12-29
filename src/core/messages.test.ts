import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Backend, MediaKind, MediaState, ResolvedMedia, ScrobbleEvent } from '../types';

const { store } = vi.hoisted(() => ({
  store: new Map<string, unknown>(),
}));

vi.mock('wxt/browser', async () => ({
  browser: {
    storage: (await import('../test/fake-storage')).fakeStorage(store),
  },
}));

import { handleHeartbeat } from './messages';
import { LONGFORM_KEY } from './longform';
import { MUSIC_KEY } from './music-capture';
import { decisionKey } from './resolver/cache';
import { addCourse, addLesson, learning, readLearning, LEARNING_KEY } from './learning';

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
  clock += 25_000;
  return {
    connectorId: 'generic-video',
    kind: 'movie',
    url: 'https://example.com/watch',
    rawTitle: 'Some Movie',
    progress: 0.1,
    paused: false,
    duration: 100,
    capturedAt: clock,
    ...overrides,
  };
}

async function history(): Promise<ScrobbleEvent[]> {
  return (store.get('history') as ScrobbleEvent[] | undefined) ?? [];
}

beforeEach(() => {
  store.clear();
  clock = 0;
});
afterEach(() => vi.unstubAllGlobals());

function holdUntil(key: string, change: () => void) {
  const blocked = vi.fn(change);
  vi.stubGlobal('navigator', {
    locks: {
      request: async (requested: string, action: () => Promise<void>) => {
        if (requested === 'omni:storage:' + key && !blocked.mock.calls.length) blocked();
        return action();
      },
    },
  });
  return blocked;
}

describe('capture policy after queued local writes', () => {
  it('does not start ordinary tracking when a site exclusion is saved during the session lock wait', async () => {
    const pending = beat();
    const reached = holdUntil('sessions', () =>
      store.set('settings', { blocklist: { titles: [], sites: ['https://example.com/watch'] } }),
    );
    expect(await handleHeartbeat(pending, { canCapture: async () => true })).toEqual([]);
    expect(reached).toHaveBeenCalledOnce();
    expect(Object.keys(store.get('sessions') ?? {})).toHaveLength(0);
    expect(await history()).toEqual([]);
  });

  it('uses a newly marked not-media decision at the Journal writer without opening provider work', async () => {
    const pending = beat({
      connectorId: 'custom-article',
      duration: undefined,
    });
    const reached = holdUntil(LONGFORM_KEY, () =>
      store.set(decisionKey('not-media', pending), true),
    );
    expect(
      await handleHeartbeat(pending, {
        longformOwner: 'fixture-native-document',
        canCapture: async () => true,
      }),
    ).toEqual([]);
    expect(reached).toHaveBeenCalledOnce();
    expect(store.get(LONGFORM_KEY)).toBeUndefined();
    expect(store.get('queue')).toBeUndefined();
  });

  it('contains explicit custom audio in the local Journal across revocation and resume', async () => {
    vi.stubGlobal('navigator', {
      locks: { request: async (_: string, action: () => Promise<unknown>) => action() },
    });
    const audio = beat({
      connectorId: 'custom-audio',
      rawTitle: 'Local instrumental audio fixture',
      url: 'https://example.com/audio/fixture',
      progress: 0.1,
      position: 10,
      capturedAt: 1000,
    });
    let allowed = false;
    const deps = {
      longformOwner: 'fixture-native-document',
      canCapture: async () => allowed,
      canResolveSource: vi.fn(() => Promise.resolve(true)),
    };
    expect(await handleHeartbeat(audio, deps)).toEqual([]);
    expect(store.get(LONGFORM_KEY)).toBeUndefined();
    allowed = true;
    expect(await handleHeartbeat(audio, deps)).toEqual([]);
    const rows = store.get(LONGFORM_KEY) as { id: string }[];
    expect(rows).toMatchObject([{ category: 'audio', position: 10, progress: 0.1 }]);
    allowed = false;
    expect(
      await handleHeartbeat({ ...audio, position: 20, progress: 0.2, capturedAt: 11000 }, deps),
    ).toEqual([]);
    expect(store.get(LONGFORM_KEY)).toEqual(rows);
    allowed = true;
    expect(
      await handleHeartbeat(
        { ...audio, position: 21, progress: 0.21, capturedAt: 12000 },
        { ...deps, longformAttentionInterruptedAt: 11000 },
      ),
    ).toEqual([]);
    expect(store.get(LONGFORM_KEY)).toMatchObject([
      { id: rows[0]!.id, category: 'audio', position: 21, intervals: [] },
    ]);
    expect(deps.canResolveSource).not.toHaveBeenCalled();
    expect(store.get('queue')).toBeUndefined();
    expect(store.get(MUSIC_KEY)).toBeUndefined();
    expect(await history()).toEqual([]);
  });

  it('checks a title block inside the exact learning store writer', async () => {
    let data = addCourse(learning(undefined), 'Course', '');
    data = addLesson(data, data.courses[0]!.id, 'Lesson', 'https://youtu.be/abcdefghijk');
    store.set(LEARNING_KEY, data);
    const reached = holdUntil(LEARNING_KEY, () =>
      store.set('settings', { blocklist: { titles: ['Some Movie'], sites: [] } }),
    );
    expect(
      await handleHeartbeat(
        beat({
          connectorId: 'youtube',
          url: 'https://www.youtube.com/watch?v=abcdefghijk',
          position: 50,
        }),
        { arbitration: { occurrenceId: 'lesson' }, canCapture: async () => true },
      ),
    ).toEqual([]);
    expect(reached).toHaveBeenCalledOnce();
    expect(await readLearning()).toEqual(data);
    expect(store.get('queue')).toBeUndefined();
  });

  it('checks a title block inside the exact music store writer while preserving the prior local data', async () => {
    store.set('settings', { musicCapture: true });
    const prev = { version: 1, sessions: {}, listens: [] };
    store.set(MUSIC_KEY, prev);
    const reached = holdUntil(MUSIC_KEY, () =>
      store.set('settings', {
        musicCapture: true,
        blocklist: { titles: ['Some Movie'], sites: [] },
      }),
    );
    expect(
      await handleHeartbeat(
        beat({
          connectorId: 'youtube-music',
          creator: 'Synthetic artist',
          url: 'https://music.youtube.com/watch?v=abcdefghijk',
          position: 50,
        }),
        { arbitration: { occurrenceId: 'music' }, canCapture: async () => true },
      ),
    ).toEqual([]);
    expect(reached).toHaveBeenCalledOnce();
    expect(store.get(MUSIC_KEY)).toEqual(prev);
    expect(store.get('queue')).toBeUndefined();
  });
});

describe('learning routing boundary', () => {
  it('routes selected YouTube lessons locally and never searches or queues a provider', async () => {
    let data = addCourse(learning(undefined), 'Course', '');
    data = addLesson(data, data.courses[0]!.id, 'Lesson', 'https://youtu.be/abcdefghijk');
    store.set(LEARNING_KEY, data);
    const backend = fakeBackend([CANDIDATE]);
    const search = vi.spyOn(backend, 'search');
    const options = { candidates: [backend], arbitration: { occurrenceId: 'lesson-one' } };
    for (const progress of [0.1, 0.4, 0.7, 0.9]) {
      expect(
        await handleHeartbeat(
          beat({
            connectorId: 'youtube',
            url: 'https://www.youtube.com/watch?v=abcdefghijk',
            position: progress * 100,
            progress,
          }),
          options,
        ),
      ).toEqual([]);
    }
    expect((await readLearning()).courses[0]?.lessons[0]?.observedDone).toBe(true);
    expect(await history()).toEqual([]);
    expect(store.get('queue')).toBeUndefined();
    expect(search).not.toHaveBeenCalled();
  });

  it('suppresses selected playback without permission or arbitration evidence', async () => {
    let data = addCourse(learning(undefined), 'Course', '');
    data = addLesson(data, data.courses[0]!.id, 'Lesson', 'https://youtu.be/abcdefghijk');
    store.set(LEARNING_KEY, data);
    const state = beat({
      connectorId: 'youtube',
      url: 'https://www.youtube.com/watch?v=abcdefghijk',
    });
    expect(await handleHeartbeat(state)).toEqual([]);
    expect(
      await handleHeartbeat(state, {
        arbitration: { occurrenceId: 'lesson-one' },
        canCapture: async () => false,
      }),
    ).toEqual([]);
    expect(await readLearning()).toEqual(data);
    expect(await history()).toEqual([]);
  });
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
    // The original session is untouched; after the gap, observe playback again.
    await handleHeartbeat(beat({ progress: 0.65 }));
    const events = await handleHeartbeat(beat({ progress: 0.85 }));
    expect(events).toHaveLength(1);
    expect(events[0]?.state.rawTitle).toBe('Some Movie');
  });

  it('tracks a playing heartbeat from another origin independently', async () => {
    await handleHeartbeat(beat({ progress: 0.4 }));
    const otherTab = beat({
      url: 'https://other.com/watch',
      rawTitle: 'Other Thing',
      progress: 0.4,
    });
    expect(await handleHeartbeat(otherTab)).toEqual([]);
    const events = await handleHeartbeat(
      beat({ url: 'https://other.com/watch', rawTitle: 'Other Thing', progress: 0.85 }),
    );
    expect(events).toHaveLength(1);
    expect(events[0]?.state.rawTitle).toBe('Other Thing');
    await handleHeartbeat(beat({ progress: 0.65 }));
    const original = await handleHeartbeat(beat({ progress: 0.85 }));
    expect(original[0]?.state.rawTitle).toBe('Some Movie');
    expect(await history()).toHaveLength(2);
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
    expect(store.get('sessions')).toBeUndefined();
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
    expect(events[0]).toMatchObject({ status: 'pending', resolutionPending: false });
    expect(events).toEqual(await history());
    expect(store.get('queue')).toBeUndefined();
  });

  it('holds a low-confidence title for confirmation instead of sending it', async () => {
    const candidates = [fakeBackend([{ ...CANDIDATE, title: 'Something Unrelated Entirely' }])];
    await handleHeartbeat(beat({ progress: 0.5 }), { candidates });
    const events = await handleHeartbeat(beat({ progress: 0.85 }), { candidates });
    expect(events[0]).toMatchObject({ status: 'needs-confirmation', resolutionPending: false });
    expect(events).toEqual(await history());
    expect(store.get('queue')).toBeUndefined();
  });

  it('does not acknowledge local completion if that pending capture disappeared while resolving', async () => {
    const backend = fakeBackend([CANDIDATE], ['novel']);
    vi.spyOn(backend, 'isConnected').mockImplementation(async () => {
      store.set('history', []);
      return true;
    });
    const candidates = [backend];
    await handleHeartbeat(beat({ progress: 0.5 }), { candidates });
    await expect(handleHeartbeat(beat({ progress: 0.85 }), { candidates })).resolves.toEqual([]);
    expect(await history()).toEqual([]);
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

describe('DEF-017 resolved identity blocklist', () => {
  it('never queues a resolved canonical title that is blocked', async () => {
    store.set('settings', { blocklist: { titles: ['Some Movie'], sites: [] } });
    store.set('alias:movie:alternate%20title:generic-video', { ...CANDIDATE, source: 'user' });
    const candidates = [fakeBackend([CANDIDATE])];
    await handleHeartbeat(beat({ rawTitle: 'Alternate Title', progress: 0.5 }), { candidates });
    await handleHeartbeat(beat({ rawTitle: 'Alternate Title', progress: 0.85 }), { candidates });
    expect(store.get('queue') ?? []).toEqual([]);
  });
});
