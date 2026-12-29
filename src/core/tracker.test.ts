import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MediaState, NowPlayingTransition } from '../types';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { applicationLedger } from './ledger/runtime';

const { store } = vi.hoisted(() => ({
  store: new Map<string, unknown>(),
}));

vi.mock('wxt/browser', async () => ({
  browser: {
    storage: (await import('../test/fake-storage')).fakeStorage(store),
  },
}));

import { generateOccurrenceId } from './id';
import {
  DEFAULT_THRESHOLDS,
  cancelTracking,
  requestLocalReread,
  selectSession,
  step,
  trackHeartbeat,
  validateThresholds,
} from './tracker';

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
    position: (overrides.progress ?? 0.1) * (overrides.duration ?? 100),
    duration: 100,
    capturedAt: clock,
    ...overrides,
  };
}

function setStateAt(state: MediaState, capturedAt: number): MediaState {
  return { ...state, capturedAt };
}

async function run(beats: MediaState[]): Promise<MediaState[]> {
  const states: MediaState[] = [];
  for (const b of beats) {
    const event = await trackHeartbeat(b);
    if (event) states.push(event.state);
  }
  return states;
}

beforeEach(() => {
  store.clear();
  clock = 0;
});

describe('tracker: scrobble decisions', () => {
  it('retains a tracking cancellation through later heartbeats and allows an explicit replay', async () => {
    const state = beat({ progress: 0.2 });
    await trackHeartbeat(state, 11);
    expect(await cancelTracking(state, 11)).toBe(true);
    expect(await trackHeartbeat(beat({ progress: 0.85 }), 11)).toBeNull();
    expect(await trackHeartbeat(beat({ progress: 0.95 }), 11)).toBeNull();
    expect(store.get('history') ?? []).toEqual([]);
    await trackHeartbeat(beat({ progress: 0.05 }), 11, undefined, undefined, {
      explicitReplay: true,
    });
    let recorded = null;
    for (const progress of [0.2, 0.4, 0.6, 0.8, 0.9]) {
      recorded = (await trackHeartbeat(beat({ progress }), 11)) ?? recorded;
    }
    expect(recorded?.id).toBeTruthy();
  });

  it('does not credit a known unfocused interval when the same playback resumes', async () => {
    const at = (progress: number, t: number) => beat({ progress, capturedAt: t });
    await trackHeartbeat(at(0.1, 10_000), 7);
    await trackHeartbeat(at(0.2, 20_000), 7);
    const [before] = Object.values(store.get('sessions')!) as ReturnType<typeof step>['session'][];
    expect(before?.watchedSeconds).toBe(10);
    await trackHeartbeat(at(0.35, 34_000), 7, undefined, undefined, {
      attentionInterruptedAt: 28_000,
    });
    const [resumed] = Object.values(store.get('sessions')!) as ReturnType<typeof step>['session'][];
    expect(resumed).toMatchObject({
      occurrenceId: before?.occurrenceId,
      watchedSeconds: 10,
      lastProgress: 0.35,
    });
    await trackHeartbeat(at(0.4, 39_000), 7, undefined, undefined, {
      attentionInterruptedAt: 28_000,
    });
    const [ongoing] = Object.values(store.get('sessions')!) as ReturnType<typeof step>['session'][];
    expect(ongoing).toMatchObject({ occurrenceId: before?.occurrenceId, watchedSeconds: 15 });
  });

  it('never credits a paused reader page or an unobserved focus gap as reading coverage', () => {
    const reading = beat({
      kind: 'novel',
      connectorId: 'generic-reading',
      rawTitle: 'Fixture chapter',
      url: 'https://example.com/read/chapter-1',
      chapter: 1,
      page: 1,
      pages: 3,
      progress: 1 / 3,
      capturedAt: 10_000,
      duration: undefined,
      position: undefined,
    });
    const first = step(undefined, reading).session!;
    const paused = step(first, {
      ...reading,
      page: 3,
      progress: 1,
      paused: true,
      capturedAt: 12_000,
    }).session!;
    expect(paused).toMatchObject({
      readingDwellMs: 0,
      observedPages: [1],
      lastProgress: 1 / 3,
      bestProgress: 1 / 3,
      lastPaused: true,
      lastSeenAt: 12_000,
    });
    const afterGap = step(
      first,
      {
        ...reading,
        page: 2,
        progress: 2 / 3,
        capturedAt: 20_000,
      },
      DEFAULT_THRESHOLDS,
      true,
    ).session!;
    expect(afterGap).toMatchObject({ readingDwellMs: 0, observedPages: [1, 2] });
    expect(step(afterGap, { ...reading, capturedAt: 23_000 }).session?.readingDwellMs).toBe(3_000);
  });

  it('cannot persist a Started row if the final ledger authorization fails', async () => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    vi.stubGlobal('IDBKeyRange', IDBKeyRange);
    try {
      const stillAuthorized = vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
      expect(await trackHeartbeat(beat(), 7, stillAuthorized)).toBeNull();
      expect(stillAuthorized).toHaveBeenCalledTimes(2);
      expect(await (await applicationLedger()).historyPage()).toEqual([]);
      expect(await (await applicationLedger()).sessionSnapshot()).toEqual({});
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('scrobbles once when normal playback crosses 80%', async () => {
    const states = await run([
      beat({ progress: 0.1 }),
      beat({ progress: 0.25 }),
      beat({ progress: 0.4 }),
      beat({ progress: 0.55 }),
      beat({ progress: 0.7 }),
      beat({ progress: 0.85 }),
      beat({ progress: 0.95 }),
    ]);
    expect(states).toHaveLength(1);
    expect(states[0]).toMatchObject({ progress: 0.85 });
  });

  it('pins the full ScrobbleEvent shape and stable reserved UUIDv7 identity', async () => {
    await trackHeartbeat(beat({ progress: 0.65 }));
    const event = await trackHeartbeat(beat({ progress: 0.85 }));
    expect(event).toMatchObject({ status: 'pending', attempts: 0, delivered: {} });
    expect(event?.createdAt).toBeGreaterThan(0);
    expect(event?.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
    const sessions = store.get('sessions') as Record<string, { occurrenceId: string }>;
    expect(Object.values(sessions)[0]?.occurrenceId).toBe(event?.id);
    expect(generateOccurrenceId(10_000)).not.toBe(event?.id);
  });

  it('records plausible final playback on pause before the next polling tick', async () => {
    const first = beat({ progress: 0.7 });
    const last = beat({ progress: 0.85, paused: true });
    expect(step(step(undefined, first).session ?? undefined, last).event).not.toBeNull();
  });

  it('does not carry observed coverage between distinct same-title source videos', async () => {
    const a = beat({ connectorId: 'youtube', url: 'https://youtube.com/watch?v=first' });
    const b = beat({ connectorId: 'youtube', url: 'https://youtube.com/watch?v=second' });
    const first = step(undefined, a);
    const next = step(first.session ?? undefined, { ...b, progress: 0.85 });
    expect(next.event).toBeNull();
    expect(next.session?.watchedSeconds).toBe(0);
  });

  it('never reuses a completed tracker occurrence on explicit replay', async () => {
    await trackHeartbeat(beat({ progress: 0.65 }), 1);
    const first = await trackHeartbeat(beat({ progress: 0.85 }), 1);
    expect(first?.id).toBeTruthy();
    const arbitration = { occurrenceId: first!.id, explicitReplay: true };
    await trackHeartbeat(beat({ progress: 0.05 }), 1, undefined, undefined, arbitration);
    let replay = null;
    for (const progress of [0.2, 0.4, 0.6, 0.8, 0.9]) {
      replay = (await trackHeartbeat(beat({ progress }), 1)) ?? replay;
    }
    expect(replay?.id).toBeTruthy();
    expect(replay?.id).not.toBe(first?.id);
  });

  it('scrobbles when the player reaches the end', async () => {
    const states = await run([beat({ progress: 0.79 }), beat({ progress: 1 })]);
    expect(states).toHaveLength(1);
    expect(states[0]?.progress).toBe(1);
  });

  it('keeps exactly one scrobble across a pause and resume spanning the abandonment window', async () => {
    const states = await run([
      setStateAt(beat({ progress: 0.6 }), 0),
      setStateAt(beat({ progress: 0.75 }), 10_000),
      setStateAt(beat({ progress: 0.78 }), 20_000),
      // user pauses and walks away; nothing arrives for more than five minutes
      setStateAt(beat({ progress: 0.9 }), 330_000),
    ]);
    expect(states).toHaveLength(1);
    expect(states[0]).toMatchObject({ progress: 0.9 });
  });

  it('a session that already scrobbled stays quiet after an abandoned gap', async () => {
    const states = await run([
      setStateAt(beat({ progress: 0.65 }), 0),
      setStateAt(beat({ progress: 0.82 }), 10_000),
      setStateAt(beat({ progress: 0.84 }), 20_000),
      setStateAt(beat({ progress: 0.3, position: 180 }), 340_000),
    ]);
    expect(states).toHaveLength(1);
  });

  it('an episode change mid-session ends it and scrobbles only the new episode', async () => {
    const states = await run([
      beat({ rawTitle: 'Series X', kind: 'show', season: 1, episode: 1, progress: 0.5 }),
      beat({ rawTitle: 'Series X', kind: 'show', season: 1, episode: 2, progress: 0.65 }),
      beat({ rawTitle: 'Series X', kind: 'show', season: 1, episode: 2, progress: 0.85 }),
    ]);
    expect(states).toHaveLength(1);
    expect(states[0]).toMatchObject({ season: 1, episode: 2, progress: 0.85 });
  });

  it('never emits for a 45-second clip', async () => {
    const states = await run([
      beat({ duration: 45, progress: 0.5 }),
      beat({ duration: 45, progress: 1 }),
    ]);
    expect(states).toHaveLength(0);
  });

  it.each([
    ['infinite (live stream)', Number.POSITIVE_INFINITY],
    ['NaN (no metadata yet)', Number.NaN],
    ['zero (ad break)', 0],
  ])('ignores %s durations entirely', async (_name, duration) => {
    const states = await run([beat({ duration, progress: 1 }), beat({ duration, progress: 1 })]);
    expect(states).toHaveLength(0);
  });

  it('backwards seeking does not un-scrobble', async () => {
    const states = await run([
      beat({ progress: 0.65 }),
      beat({ progress: 0.85 }),
      beat({ progress: 0.2 }),
      beat({ progress: 0.15 }),
    ]);
    expect(states).toHaveLength(1);
  });

  it('does not start from a paused heartbeat but accepts active playback at zero', async () => {
    expect(await trackHeartbeat(beat({ paused: true, progress: 0.9 }))).toBeNull();
    expect(store.get('sessions') ?? {}).toEqual({});
    expect(await trackHeartbeat(beat({ progress: 0 }))).toBeNull();
    expect(Object.keys(store.get('sessions') ?? {})).toHaveLength(1);
    await trackHeartbeat(beat({ progress: 0.65 }));
    const event = await trackHeartbeat(beat({ progress: 0.85 }));
    expect(event?.state.progress).toBe(0.85);
  });

  it('persists the session through the storage wrapper between heartbeats', async () => {
    await trackHeartbeat(beat({ progress: 0.3 }));
    const stored = store.get('sessions') as Record<string, unknown>;
    expect(Object.values(stored)[0]).toMatchObject({
      rawTitle: 'Some Movie',
      bestProgress: 0.3,
      scrobbled: false,
    });
    expect(store.has('session')).toBe(false);
  });
});

describe('back and forward across actual video document activations', () => {
  it('resumes the parked local occurrence without duplicate, unobserved coverage, or deleted-row revival', async () => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    vi.stubGlobal('IDBKeyRange', IDBKeyRange);
    try {
      const aMedia = { url: 'https://example.com/a', rawTitle: 'First navigation fixture' };
      const bMedia = { url: 'https://example.com/b', rawTitle: 'Second navigation fixture' };
      const a = beat({ ...aMedia, progress: 0.2 });
      await trackHeartbeat(a, 17, undefined, undefined, { nativeVideoDocument: 'doc-a' });
      const db = await applicationLedger();
      const [original] = await db.historyPage(10);
      expect(original?.state.rawTitle).toBe(aMedia.rawTitle);
      const first = beat({ ...bMedia, progress: 0.3 });
      await trackHeartbeat(first, 17, undefined, undefined, { nativeVideoDocument: 'doc-b' });
      const b = (await db.historyPage(10)).find((row) => row.state.rawTitle === bMedia.rawTitle)!;
      clock += 60_000;
      const resumed = beat({ ...aMedia, progress: 0.5 });
      await trackHeartbeat(resumed, 17, undefined, undefined, {
        nativeVideoDocument: 'doc-a',
        attentionInterruptedAt: resumed.capturedAt,
      });
      const reread = await db.historyPage(10);
      expect(reread.map((row) => row.id).sort()).toEqual([b.id, original!.id].sort());
      expect(reread.find((row) => row.id === original!.id)?.state.position).toBe(50);
      const sessions = Object.values(await db.sessionSnapshot());
      expect(sessions.find((row) => row.occurrenceId === original!.id)?.watchedSeconds ?? 0).toBe(
        0,
      );

      await db.delete(b.id);
      await trackHeartbeat(beat({ ...bMedia, progress: 0.6 }), 17, undefined, undefined, {
        nativeVideoDocument: 'doc-b',
      });
      expect((await db.historyPage(10)).map((row) => row.id)).toEqual([original!.id]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('explicit local manga reread', () => {
  it('requires fresh active dwell, retains the old record and never resolves the reread', async () => {
    clock = Date.now() - 40_000;
    const url = 'https://mangadex.org/chapter/12345678-1234-1234-1234-123456789abc';
    const reading = (progress: number, paused = false) =>
      beat({ connectorId: 'mangadex', kind: 'manga', url, chapter: 2, progress, paused });
    let first = null;
    for (const progress of [0.2, 0.5, 0.8, 1]) {
      first = (await trackHeartbeat(reading(progress), 7)) ?? first;
    }
    expect(first?.id).toBeTruthy();
    const id = first!.id;
    expect(await requestLocalReread(8, url, id, async () => true)).toBe(false);
    expect(await requestLocalReread(7, url, id, async () => false)).toBe(false);
    expect(await requestLocalReread(7, url, id, async () => true)).toBe(true);
    expect(await requestLocalReread(7, url, id, async () => true)).toBe(false);
    expect(await trackHeartbeat(reading(1, true), 7)).toBeNull();
    expect(await trackHeartbeat(reading(1), 7)).toBeNull();
    expect(await trackHeartbeat(reading(1), 7)).toBeNull();
    expect(await trackHeartbeat(reading(1), 7)).toBeNull();
    // A sample away from the chapter start must not consume the request.
    const pending = store.get('sessions') as Record<string, { rereadRequestedAt?: number }>;
    expect(Object.values(pending)[0]?.rereadRequestedAt).toBeDefined();
    expect(await trackHeartbeat(reading(0.1), 7)).toBeNull();
    let second = null;
    for (const progress of [0.4, 0.7, 1, 1]) {
      second = (await trackHeartbeat(reading(progress), 7)) ?? second;
    }
    expect(second).toMatchObject({ localReread: true, resolutionPending: false, delivered: {} });
    expect(second?.id).not.toBe(id);
    expect(store.get('history')).toEqual(expect.arrayContaining([first, second]));
  });

  it('requires a near-start sample to consume a reread request', async () => {
    clock = Date.now() - 40_000;
    const url = 'https://mangadex.org/chapter/12345678-1234-1234-1234-123456789abc';
    const reading = (progress: number, page?: number, pages?: number) =>
      beat({
        connectorId: 'mangadex',
        kind: 'manga',
        url,
        chapter: 2,
        progress,
        ...(page !== undefined ? { page } : {}),
        ...(pages !== undefined ? { pages } : {}),
      });
    let first = null;
    for (const page of [2, 6, 10, 10]) {
      first = (await trackHeartbeat(reading(page / 10, page, 10), 9)) ?? first;
    }
    expect(first?.id).toBeTruthy();
    const id = first!.id;
    expect(await requestLocalReread(9, url, id, async () => true)).toBe(true);
    // Last page or a mid-chapter page does not start the reread.
    expect(await trackHeartbeat(reading(1, 10, 10), 9)).toBeNull();
    expect(await trackHeartbeat(reading(0.5, 5, 10), 9)).toBeNull();
    expect(await trackHeartbeat(reading(0.1, 1, 10), 9)).toBeNull();
    const sessions = store.get('sessions') as Record<string, { occurrenceId?: string }>;
    expect(Object.values(sessions)[0]?.occurrenceId).not.toBe(id);
  });
});

describe('tracker: reading scrobble decisions', () => {
  function readingBeat(overrides: Partial<MediaState> = {}): MediaState {
    clock += 10_000;
    return {
      connectorId: 'generic-reading',
      kind: 'novel',
      url: 'https://reader.example.com/book/1',
      rawTitle: 'Some Novel',
      progress: 0.1,
      paused: false,
      position: undefined,
      duration: undefined,
      chapter: 1,
      capturedAt: clock,
      ...overrides,
    };
  }

  it('does not scrobble on fast scrolling without dwell', async () => {
    const states = await run([
      readingBeat({ progress: 0.5 }),
      readingBeat({ progress: 0.8 }),
      readingBeat({ progress: 0.9 }),
    ]);
    expect(states).toHaveLength(0);
  });

  it('scrobbles after 30s dwell with sufficient scroll depth', async () => {
    await trackHeartbeat(readingBeat({ progress: 0.5 }));
    // Advance time 30s (3 beats of 10s each) then check scrobble
    const states = await run([
      readingBeat({ progress: 0.6 }), // 10s
      readingBeat({ progress: 0.7 }), // 20s
      readingBeat({ progress: 0.9 }), // 30s
    ]);
    expect(states.length).toBeGreaterThanOrEqual(1);
  });

  it('does not complete a partially read chapter merely by navigating forward', async () => {
    const states1 = await run([
      readingBeat({ chapter: 1, rawTitle: 'Series Title', progress: 0.6 }),
      readingBeat({ chapter: 2, rawTitle: 'Series Title' }),
    ]);
    expect(states1).toHaveLength(0);
  });

  it('records each completed chapter once in a continuous reading session', async () => {
    const states = await run(
      [1, 2, 3].flatMap((chapter) =>
        [0.2, 0.5, 0.8, 1, 1].map((progress) => readingBeat({ chapter, progress })),
      ),
    );
    expect(states.map((state) => state.chapter)).toEqual([1, 2, 3]);
  });

  it('records the chapter just left, including its URL and progress', async () => {
    const states = await run([
      ...[0.2, 0.5, 0.8, 0.95].map((progress) =>
        readingBeat({ chapter: 1, url: 'https://reader.example.com/1', progress }),
      ),
      readingBeat({ chapter: 2, url: 'https://reader.example.com/2', progress: 0 }),
      ...[0.2, 0.5, 0.8, 1].map((progress) =>
        readingBeat({ chapter: 2, url: 'https://reader.example.com/2', progress }),
      ),
    ]);
    expect(states.map((state) => [state.chapter, state.url, state.progress])).toEqual([
      [1, 'https://reader.example.com/1', 0.95],
      [2, 'https://reader.example.com/2', 1],
    ]);
  });

  it('does not treat backward chapter navigation as completion', async () => {
    const states = await run([
      readingBeat({ chapter: 3, progress: 0.2 }),
      readingBeat({ chapter: 2, progress: 0.2 }),
    ]);
    expect(states).toHaveLength(0);
  });

  it('does not inherit dwell time from another chapter', async () => {
    const states = await run([
      readingBeat({ chapter: 1, progress: 1 }),
      readingBeat({ chapter: 1, progress: 1 }),
      readingBeat({ chapter: 1, progress: 1 }),
      readingBeat({ chapter: 1, progress: 1 }),
      readingBeat({ chapter: 2, progress: 0.9 }),
    ]);
    expect(states.map((state) => state.chapter)).toEqual([1]);
  });

  it('chapter 12.5 survives the whole path', async () => {
    await trackHeartbeat(readingBeat({ chapter: 12, rawTitle: 'Series Title', progress: 0.6 }));
    const states = await run([readingBeat({ chapter: 12.5, rawTitle: 'Series Title' })]);
    expect(states).toHaveLength(0);
    const fractional = await run(
      [0.4, 0.7, 1].map((progress) =>
        readingBeat({ chapter: 12.5, rawTitle: 'Series Title', progress }),
      ),
    );
    expect(fractional).toHaveLength(1);
    expect(fractional[0]?.chapter).toBe(12.5);
  });
});

describe('tracker: manga distinct page evidence', () => {
  const url = 'https://mangadex.org/chapter/12345678-1234-1234-1234-123456789abc';
  function pageBeat(page: number, pages: number, overrides: Partial<MediaState> = {}): MediaState {
    clock += 10_000;
    return {
      connectorId: 'mangadex',
      kind: 'manga',
      url,
      rawTitle: 'Some Manga - Chapter 2',
      chapter: 2,
      progress: page / pages,
      page,
      pages,
      paused: false,
      capturedAt: clock,
      ...overrides,
    };
  }

  it('does not complete a multi-page chapter opened directly at the last page', async () => {
    const states = await run([
      pageBeat(10, 10),
      pageBeat(10, 10),
      pageBeat(10, 10),
      pageBeat(10, 10),
      pageBeat(10, 10),
    ]);
    expect(states).toHaveLength(0);
  });

  it('completes once a second distinct page is observed in the same session', async () => {
    const early = await run([pageBeat(10, 10), pageBeat(10, 10), pageBeat(10, 10)]);
    expect(early).toHaveLength(0);
    const done = await trackHeartbeat(pageBeat(9, 10));
    expect(done?.state.page).toBe(9);
  });

  it('applies the page evidence gate to a paged generic reader', async () => {
    const url = 'https://reader.example.com/book/1/chapter/2';
    const genericBeat = (page: number, pages: number) =>
      pageBeat(page, pages, {
        connectorId: 'generic-reading',
        kind: 'novel',
        url,
        rawTitle: 'Some Novel - Chapter 2',
      });
    const early = await run([genericBeat(10, 10), genericBeat(10, 10), genericBeat(10, 10)]);
    expect(early).toHaveLength(0);
    const done = await trackHeartbeat(genericBeat(9, 10));
    expect(done?.state).toMatchObject({ page: 9, pages: 10 });
  });

  it('keeps a legitimate one-page chapter completable after dwell', async () => {
    const states = await run([pageBeat(1, 1), pageBeat(1, 1), pageBeat(1, 1), pageBeat(1, 1)]);
    expect(states).toHaveLength(1);
    expect(states[0]).toMatchObject({ page: 1, pages: 1, progress: 1 });
  });
});

describe('tracker: configurable scrobble thresholds (CS-075)', () => {
  it('validates thresholds within allowed ranges and rejects out-of-range values', () => {
    expect(validateThresholds({ videoThreshold: 0.5 }).valid).toBe(true);
    expect(validateThresholds({ videoThreshold: -0.1 }).valid).toBe(false);
    expect(validateThresholds({ videoThreshold: 1.1 }).valid).toBe(false);
    expect(validateThresholds({ videoThreshold: NaN }).valid).toBe(false);

    expect(validateThresholds({ minDurationSeconds: 120 }).valid).toBe(true);
    expect(validateThresholds({ minDurationSeconds: 0 }).valid).toBe(false);
    expect(validateThresholds({ minDurationSeconds: -10 }).valid).toBe(false);

    expect(validateThresholds({ readingThreshold: 0.75 }).valid).toBe(true);
    expect(validateThresholds({ readingThreshold: 1.5 }).valid).toBe(false);

    expect(validateThresholds({ readingDwellSeconds: 15 }).valid).toBe(true);
    expect(validateThresholds({ readingDwellSeconds: 0 }).valid).toBe(false);
  });

  it('pure step honours custom video and reading thresholds', () => {
    const custom = {
      videoThreshold: 0.5,
      minDurationSeconds: 30,
      readingThreshold: 0.7,
      readingDwellSeconds: 10,
    };

    // Video at 0.55 triggers with custom threshold 0.5, but wouldn't with default 0.8
    const videoBeat: MediaState = {
      connectorId: 'generic-video',
      kind: 'movie',
      url: 'https://example.com/watch',
      rawTitle: 'Custom Movie',
      progress: 0.55,
      paused: false,
      position: 35,
      duration: 50, // > 30s custom min duration, but < 60s default
      capturedAt: 1000,
    };
    const defaultRes = step(undefined, videoBeat, DEFAULT_THRESHOLDS);
    expect(defaultRes.event).toBeNull(); // rejected because duration < 60s and progress < 0.8

    const initial = step(undefined, { ...videoBeat, progress: 0.35 }, custom);
    const customRes = step(
      initial.session ?? undefined,
      { ...videoBeat, capturedAt: 11000 },
      custom,
    );
    expect(customRes.event).not.toBeNull();
  });

  it('trackHeartbeat uses thresholds configured in storage', async () => {
    store.set('settings', {
      thresholds: {
        videoThreshold: 0.4,
        minDurationSeconds: 60,
      },
    });

    const states = await run([
      beat({ progress: 0.1 }),
      beat({ progress: 0.25 }),
      beat({ progress: 0.45 }),
    ]);
    expect(states).toHaveLength(1);
    expect(states[0]?.progress).toBe(0.45);
  });

  it('does not apply a legacy title-wide correction to a new episode occurrence', async () => {
    store.set('alias:correction:some movie', { season: 1, episode: 4 });

    const states = await run([
      beat({ rawTitle: 'Some Movie', episode: 3, progress: 0.65 }),
      beat({ rawTitle: 'Some Movie', episode: 3, progress: 0.85 }),
    ]);
    expect(states).toHaveLength(1);
    expect(states[0]?.episode).toBe(3);
  });
});

describe('DEF-017 finite threshold validation', () => {
  it.each([Infinity, -Infinity, NaN])('rejects non-finite duration and dwell %s', (value) => {
    expect(validateThresholds({ minDurationSeconds: value }).valid).toBe(false);
    expect(validateThresholds({ readingDwellSeconds: value }).valid).toBe(false);
  });
});

describe('DEF-025 consumption evidence boundaries', () => {
  it('does not complete a static page at the end of a video', async () => {
    expect(await run(Array.from({ length: 8 }, () => beat({ progress: 1 })))).toEqual([]);
  });

  it('does not complete a brief preview even when it reports full progress', async () => {
    expect(
      await run([beat({ duration: 8, progress: 0 }), beat({ duration: 8, progress: 1 })]),
    ).toEqual([]);
  });

  it('does not emit a capture from non-finite progress', async () => {
    expect(
      await run([beat({ progress: Number.NaN }), beat({ progress: Number.POSITIVE_INFINITY })]),
    ).toEqual([]);
  });
});

describe('DEF-028 active-tab session selection', () => {
  it('selects the requested tab even when a different tab was seen more recently', () => {
    const now = Date.now();
    const a = {
      connectorId: 'generic-video',
      kind: 'movie' as const,
      url: 'https://a.example/watch',
      rawTitle: 'Active tab',
      bestProgress: 0.4,
      startedAt: now - 10_000,
      lastSeenAt: now - 2000,
      scrobbled: false,
      tabId: 11,
    };
    const b = { ...a, tabId: 12, rawTitle: 'Other tab', lastSeenAt: now };
    expect(selectSession({ a, b }, 11)).toEqual(['a', a]);
    expect(selectSession({ a, b }, 12)).toEqual(['b', b]);
    expect(selectSession({ a, b }, 13)).toBeUndefined();
    expect(selectSession({ a, b }, 11, 'https://a.example/watch')).toEqual(['a', a]);
    expect(selectSession({ a, b }, 11, 'https://a.example/list')).toBeUndefined();
    const youtube = { ...a, connectorId: 'youtube', url: 'https://youtube.com/watch?v=abc' };
    expect(selectSession({ youtube }, 11, 'https://youtube.com/watch?v=abc&t=4')).toEqual([
      'youtube',
      youtube,
    ]);
    expect(selectSession({ youtube }, 11, 'https://youtube.com/watch?v=other')).toBeUndefined();
  });
});

describe('DEF-026 active reading dwell', () => {
  it('does not count hidden time or a suspended gap toward reading completion', async () => {
    const a = beat({ kind: 'novel', chapter: 1, progress: 1, duration: undefined });
    expect(await trackHeartbeat(a)).toBeNull();
    expect(
      await trackHeartbeat({ ...a, paused: true, capturedAt: a.capturedAt + 1000 }),
    ).toBeNull();
    expect(await trackHeartbeat({ ...a, capturedAt: a.capturedAt + 360000 })).toBeNull();
    expect(await trackHeartbeat({ ...a, capturedAt: a.capturedAt + 370000 })).toBeNull();
    expect(await trackHeartbeat({ ...a, capturedAt: a.capturedAt + 380000 })).toBeNull();
    expect(await trackHeartbeat({ ...a, capturedAt: a.capturedAt + 390000 })).not.toBeNull();
  });
});

describe('provider now-playing transitions', () => {
  it('emits start, pause, resume and one stop for one occurrence', async () => {
    const transitions: NowPlayingTransition[] = [];
    const onNowPlaying = (transition: NowPlayingTransition) => void transitions.push(transition);
    await trackHeartbeat(
      beat({ progress: 0.1 }),
      11,
      undefined,
      undefined,
      undefined,
      onNowPlaying,
    );
    await trackHeartbeat(
      beat({ progress: 0.2 }),
      11,
      undefined,
      undefined,
      undefined,
      onNowPlaying,
    );
    await trackHeartbeat(
      beat({ progress: 0.25, paused: true }),
      11,
      undefined,
      undefined,
      undefined,
      onNowPlaying,
    );
    await trackHeartbeat(
      beat({ progress: 0.3, paused: true }),
      11,
      undefined,
      undefined,
      undefined,
      onNowPlaying,
    );
    await trackHeartbeat(
      beat({ progress: 0.4 }),
      11,
      undefined,
      undefined,
      undefined,
      onNowPlaying,
    );
    const event = await trackHeartbeat(
      beat({ progress: 0.85 }),
      11,
      undefined,
      undefined,
      undefined,
      onNowPlaying,
    );
    expect(event).not.toBeNull();
    expect(
      transitions.map((transition) => [
        transition.phase,
        transition.state.progress,
        transition.state.paused,
      ]),
    ).toEqual([
      ['start', 0.1, false],
      ['pause', 0.25, true],
      ['start', 0.4, false],
      ['stop', 0.85, false],
    ]);
    expect(new Set(transitions.map((transition) => transition.occurrenceId)).size).toBe(1);
  });

  it('stops the previous occurrence before starting a new title', async () => {
    await trackHeartbeat(beat({ rawTitle: 'Film A', progress: 0.1 }), 11);
    const transitions: NowPlayingTransition[] = [];
    await trackHeartbeat(
      beat({ rawTitle: 'Film B', progress: 0.1 }),
      11,
      undefined,
      undefined,
      undefined,
      (transition) => void transitions.push(transition),
    );
    expect(transitions.map((transition) => transition.phase)).toEqual(['stop', 'start']);
    expect(transitions[0]?.state.rawTitle).toBe('Film A');
    expect(transitions[1]?.state.rawTitle).toBe('Film B');
    expect(transitions[0]?.occurrenceId).not.toBe(transitions[1]?.occurrenceId);
  });

  it('stops the previous occurrence when a different title arrives paused', async () => {
    await trackHeartbeat(beat({ rawTitle: 'Film A', progress: 0.1 }), 11);
    const transitions: NowPlayingTransition[] = [];
    await trackHeartbeat(
      beat({ rawTitle: 'Film B', progress: 0, paused: true }),
      11,
      undefined,
      undefined,
      undefined,
      (transition) => void transitions.push(transition),
    );
    expect(transitions).toHaveLength(1);
    expect(transitions[0]).toMatchObject({ phase: 'stop' });
    expect(transitions[0]?.state.rawTitle).toBe('Film A');
  });

  it('stops the occurrence when the user cancels tracking', async () => {
    const started: NowPlayingTransition[] = [];
    await trackHeartbeat(
      beat({ progress: 0.1 }),
      11,
      undefined,
      undefined,
      undefined,
      (transition) => void started.push(transition),
    );
    const cancelled: NowPlayingTransition[] = [];
    expect(
      await cancelTracking(beat({ progress: 0.2, paused: true }), 11, (transition) => {
        void cancelled.push(transition);
      }),
    ).toBe(true);
    expect(cancelled).toHaveLength(1);
    expect(cancelled[0]).toMatchObject({ phase: 'stop' });
    expect(cancelled[0]?.occurrenceId).toBe(started[0]?.occurrenceId);
  });

  it('stops a completed occurrence and starts a new one on explicit replay', async () => {
    const first: NowPlayingTransition[] = [];
    const onFirst = (transition: NowPlayingTransition) => void first.push(transition);
    await trackHeartbeat(beat({ progress: 0.1 }), 11, undefined, undefined, undefined, onFirst);
    for (const progress of [0.3, 0.5, 0.7, 0.85]) {
      await trackHeartbeat(beat({ progress }), 11, undefined, undefined, undefined, onFirst);
    }
    expect(first.map((transition) => transition.phase)).toEqual(['start', 'stop']);
    const replay: NowPlayingTransition[] = [];
    await trackHeartbeat(
      beat({ progress: 0.05 }),
      11,
      undefined,
      undefined,
      { explicitReplay: true },
      (transition) => void replay.push(transition),
    );
    expect(replay.map((transition) => transition.phase)).toEqual(['stop', 'start']);
    expect(replay[0]?.occurrenceId).toBe(first[0]?.occurrenceId);
    expect(replay[1]?.occurrenceId).not.toBe(first[0]?.occurrenceId);
  });

  it('does not emit a transition for a rejected short sample', async () => {
    await trackHeartbeat(beat({ progress: 0.1 }), 11);
    const transitions: NowPlayingTransition[] = [];
    await trackHeartbeat(
      beat({ progress: 0.5, duration: 30 }),
      11,
      undefined,
      undefined,
      undefined,
      (transition) => void transitions.push(transition),
    );
    expect(transitions).toEqual([]);
  });

  it('never lets a provider now-playing failure break local tracking', async () => {
    await trackHeartbeat(beat({ progress: 0.1 }), 11, undefined, undefined, undefined, () => {
      throw new Error('Provider now playing failed');
    });
    expect(Object.keys((store.get('sessions') ?? {}) as Record<string, unknown>)).toHaveLength(1);
  });
});
