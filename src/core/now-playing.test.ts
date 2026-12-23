import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MediaState, NowPlayingPhase, ResolvedMedia, ScrobbleEvent } from '../types';
import type {
  CapabilityDestination,
  DestinationCapabilities,
} from '../backends/destination-contract';

const { store } = vi.hoisted(() => ({
  store: new Map<string, unknown>(),
}));

vi.mock('wxt/browser', async () => ({
  browser: {
    storage: (await import('../test/fake-storage')).fakeStorage(store),
  },
}));

import { HttpError } from './queue';
import {
  NOW_PLAYING_KEY,
  nowPlayingOptIn,
  nowPlayingProgress,
  observeNowPlaying,
  setNowPlaying,
  type NowPlayingOccurrence,
} from './now-playing';

const capabilities: DestinationCapabilities = {
  authMode: 'oauth-device',
  availability: 'active',
  connectionAvailability: 'active',
  uiAuthKind: 'device-code',
  endpointKind: 'fixed',
  supportsHighWater: false,
  supportsIdempotencyKey: false,
  supportsNowPlaying: true,
  maxBatchSize: 1,
  consentFeature: 'tracker',
  needsResolution: false,
  selfHosted: false,
  errorTaxonomy: {
    preflightNetwork: 'retry',
    ambiguousMutation: 'uncertain',
    capacity: 'paused',
    authentication: 'paused',
    invalidPayload: 'failed',
  },
};

function destination(id = 'trakt', overrides: Partial<DestinationCapabilities> = {}) {
  const nowPlaying = vi.fn<(event: ScrobbleEvent, phase: NowPlayingPhase) => Promise<void>>(
    async () => {},
  );
  const backend: CapabilityDestination = {
    id,
    supports: ['movie', 'show'],
    isConnected: vi.fn(async () => true),
    connect: async () => {},
    disconnect: async () => {},
    search: async () => [],
    scrobble: vi.fn(async () => {}),
    nowPlaying,
    capabilities: { ...capabilities, ...overrides },
    boundary: {
      classifyFailure: () => ({
        disposition: 'uncertain',
        preserveHistory: true,
        mutationAllowed: false,
      }),
      deliver: async () => {},
    },
  };
  return { backend, nowPlaying };
}

function state(overrides: Partial<MediaState> = {}): MediaState {
  return {
    connectorId: 'generic-video',
    kind: 'movie',
    url: 'https://example.com/watch',
    rawTitle: 'Fixture Movie',
    progress: 0.4,
    paused: false,
    capturedAt: 1_700_000_000_000,
    ...overrides,
  };
}

function resolved(kind: 'movie' | 'show' = 'movie'): ResolvedMedia {
  return {
    kind,
    title: 'Fixture Movie',
    ids: kind === 'movie' ? { imdb: 'tt1', tmdb: 2, trakt: 3 } : { trakt: 4, tvdb: 5 },
    confidence: 1,
    source: 'cache',
  };
}

function book(): Record<string, NowPlayingOccurrence> {
  return (store.get(NOW_PLAYING_KEY) ?? {}) as Record<string, NowPlayingOccurrence>;
}

beforeEach(() => {
  store.clear();
  store.set('settings', { nowPlaying: { trakt: true } });
  store.set('backends:trakt', { accessToken: 'at', accountId: 'account-a' });
});

describe('now-playing opt-in', () => {
  it('writes only the selected destination and never widens consent', async () => {
    store.set('settings', {
      thresholds: { videoThreshold: 0.7 },
      nowPlaying: { trakt: true },
    });
    await setNowPlaying('simkl', true);
    expect(store.get('settings')).toEqual({
      thresholds: { videoThreshold: 0.7 },
      nowPlaying: { trakt: true, simkl: true },
    });
    expect(nowPlayingOptIn(store.get('settings'), 'simkl')).toBe(true);
    expect(nowPlayingOptIn(store.get('settings'), 'trakt')).toBe(true);
    expect(nowPlayingOptIn(undefined, 'trakt')).toBe(false);
    expect(nowPlayingOptIn({ nowPlaying: ['trakt'] }, 'trakt')).toBe(false);
    await expect(setNowPlaying('', true)).rejects.toThrow(/destination/i);
  });

  it.each([
    ['start', 0.4, 40],
    ['pause', 0.4, 40],
    ['start', 1.2, 100],
    ['pause', -0.2, 0],
    ['start', Number.NaN, 0],
    ['stop', 0.95, 79],
    ['stop', 0.2, 20],
    ['stop', 1, 79],
  ] as const)('sends %s at progress %s as %s percent', (phase, progress, percent) => {
    expect(nowPlayingProgress(phase, progress)).toBe(percent);
  });
});

describe('provider now-playing lifecycle', () => {
  it('sends nothing and resolves nothing while the destination is not opted in', async () => {
    store.delete('settings');
    const { backend, nowPlaying } = destination();
    const resolve = vi.fn(async () => ({ resolved: resolved() }));
    expect(
      await observeNowPlaying(
        { occurrenceId: 'occ-1', phase: 'start', state: state() },
        { candidates: [backend], resolve, now: () => 100 },
      ),
    ).toEqual([]);
    expect(resolve).not.toHaveBeenCalled();
    expect(nowPlaying).not.toHaveBeenCalled();
  });

  it('sends start, pause, resume and one capped stop for one occurrence', async () => {
    const { backend, nowPlaying } = destination();
    const resolve = vi.fn(async () => ({ resolved: resolved() }));
    const deps = { candidates: [backend], resolve, now: () => 100 };
    const send = (phase: NowPlayingPhase, progress: number, paused = false) =>
      observeNowPlaying({ occurrenceId: 'occ-1', phase, state: state({ progress, paused }) }, deps);

    expect(await send('start', 0.1)).toEqual([
      { phase: 'start', outcome: 'accepted', accountId: 'account-a', progress: 10, at: 100 },
    ]);
    expect(await send('start', 0.15)).toEqual([]);
    expect(await send('pause', 0.3, true)).toEqual([
      { phase: 'pause', outcome: 'accepted', accountId: 'account-a', progress: 30, at: 100 },
    ]);
    expect(await send('pause', 0.35, true)).toEqual([]);
    expect(await send('start', 0.4)).toEqual([
      { phase: 'start', outcome: 'accepted', accountId: 'account-a', progress: 40, at: 100 },
    ]);
    expect(await send('stop', 0.95)).toEqual([
      { phase: 'stop', outcome: 'accepted', accountId: 'account-a', progress: 79, at: 100 },
    ]);
    expect(await send('stop', 0.99)).toEqual([]);
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(nowPlaying.mock.calls.map(([event, phase]) => [phase, event.state.progress])).toEqual([
      ['start', 0.1],
      ['pause', 0.3],
      ['start', 0.4],
      ['stop', 0.79],
    ]);
    expect(nowPlaying.mock.calls[0]?.[0].resolved).toEqual(resolved());
    // A now-playing stop stays below the provider history threshold and never writes
    // a local history row or queues a second completion.
    expect(store.has('history')).toBe(false);
    expect(store.has('queue')).toBe(false);
    expect(book()['occ-1']?.destinations.trakt).toMatchObject({
      phase: 'stop',
      outcome: 'accepted',
      progress: 79,
    });
  });

  it('keeps separate occurrences independent for duplicate tabs', async () => {
    const { backend, nowPlaying } = destination();
    const resolve = vi.fn(async () => ({ resolved: resolved() }));
    const deps = { candidates: [backend], resolve, now: () => 100 };
    await observeNowPlaying(
      { occurrenceId: 'tab-a', phase: 'start', state: state({ rawTitle: 'Film A' }) },
      deps,
    );
    await observeNowPlaying(
      { occurrenceId: 'tab-b', phase: 'start', state: state({ rawTitle: 'Film B' }) },
      deps,
    );
    await observeNowPlaying(
      { occurrenceId: 'tab-b', phase: 'stop', state: state({ rawTitle: 'Film B' }) },
      deps,
    );
    expect(nowPlaying).toHaveBeenCalledTimes(3);
    expect(book()['tab-a']?.destinations.trakt?.phase).toBe('start');
    expect(book()['tab-b']?.destinations.trakt?.phase).toBe('stop');
    await observeNowPlaying(
      { occurrenceId: 'tab-a', phase: 'stop', state: state({ rawTitle: 'Film A' }) },
      deps,
    );
    expect(nowPlaying).toHaveBeenCalledTimes(4);
  });

  it('treats a pending claim left by a stopped worker as uncertain and never retries it', async () => {
    const { backend, nowPlaying } = destination();
    const resolve = vi.fn(async () => ({ resolved: resolved() }));
    store.set(NOW_PLAYING_KEY, {
      'occ-1': {
        occurrenceId: 'occ-1',
        resolved: resolved(),
        destinations: {
          trakt: {
            phase: 'start',
            outcome: 'pending',
            accountId: 'account-a',
            progress: 10,
            at: 1,
          },
        },
        updatedAt: 1,
      },
    });
    const deps = { candidates: [backend], resolve, now: () => 100 };
    expect(
      await observeNowPlaying(
        { occurrenceId: 'occ-1', phase: 'start', state: state({ progress: 0.1 }) },
        deps,
      ),
    ).toEqual([]);
    expect(nowPlaying).not.toHaveBeenCalled();
    expect(resolve).not.toHaveBeenCalled();
    expect(
      await observeNowPlaying(
        { occurrenceId: 'occ-1', phase: 'pause', state: state({ progress: 0.2, paused: true }) },
        deps,
      ),
    ).toHaveLength(1);
    expect(nowPlaying).toHaveBeenCalledTimes(1);
    expect(nowPlaying.mock.calls[0]?.[1]).toBe('pause');
  });

  it.each([
    [new HttpError(400, 'Bad payload'), 'rejected'],
    [new HttpError(429, 'Rate limited'), 'uncertain'],
    [new HttpError(401, 'Unauthorized'), 'uncertain'],
    [new Error('Network lost'), 'uncertain'],
  ] as const)('records one attempt as %s and never replays a stop', async (failure, outcome) => {
    const { backend, nowPlaying } = destination();
    nowPlaying.mockResolvedValueOnce(undefined).mockRejectedValueOnce(failure);
    const resolve = vi.fn(async () => ({ resolved: resolved() }));
    const deps = { candidates: [backend], resolve, now: () => 100 };
    await observeNowPlaying({ occurrenceId: 'occ-1', phase: 'start', state: state() }, deps);
    expect(
      await observeNowPlaying(
        { occurrenceId: 'occ-1', phase: 'stop', state: state({ progress: 0.95 }) },
        deps,
      ),
    ).toEqual([{ phase: 'stop', outcome, accountId: 'account-a', progress: 79, at: 100 }]);
    expect(
      await observeNowPlaying(
        { occurrenceId: 'occ-1', phase: 'stop', state: state({ progress: 0.95 }) },
        deps,
      ),
    ).toEqual([]);
    expect(nowPlaying).toHaveBeenCalledTimes(2);
    expect(book()['occ-1']?.destinations.trakt?.outcome).toBe(outcome);
  });

  it('does not redirect an occurrence after the destination account changes', async () => {
    const { backend, nowPlaying } = destination();
    const resolve = vi.fn(async () => ({ resolved: resolved() }));
    const deps = { candidates: [backend], resolve, now: () => 100 };
    await observeNowPlaying({ occurrenceId: 'occ-1', phase: 'start', state: state() }, deps);
    store.set('backends:trakt', { accessToken: 'new', accountId: 'account-b' });
    expect(
      await observeNowPlaying(
        { occurrenceId: 'occ-1', phase: 'pause', state: state({ paused: true }) },
        deps,
      ),
    ).toEqual([]);
    expect(
      await observeNowPlaying({ occurrenceId: 'occ-1', phase: 'stop', state: state() }, deps),
    ).toEqual([]);
    expect(nowPlaying).toHaveBeenCalledTimes(1);
  });

  it('sends nothing while the destination is disconnected', async () => {
    const { backend, nowPlaying } = destination();
    vi.mocked(backend.isConnected).mockResolvedValue(false);
    expect(
      await observeNowPlaying(
        { occurrenceId: 'occ-1', phase: 'start', state: state() },
        { candidates: [backend], resolve: vi.fn(async () => ({ resolved: resolved() })) },
      ),
    ).toEqual([]);
    expect(nowPlaying).not.toHaveBeenCalled();
  });

  it('requires a resolved identity before any provider call', async () => {
    const { backend, nowPlaying } = destination();
    expect(
      await observeNowPlaying(
        { occurrenceId: 'occ-1', phase: 'start', state: state() },
        { candidates: [backend], resolve: vi.fn(async () => ({})) },
      ),
    ).toEqual([]);
    expect(nowPlaying).not.toHaveBeenCalled();
    expect(store.has(NOW_PLAYING_KEY)).toBe(false);
  });

  it('only publishes to opted-in destinations that declare the contract', async () => {
    store.set('settings', { nowPlaying: { trakt: true, simkl: true } });
    const trakt = destination('trakt');
    const simkl = destination('simkl', { supportsNowPlaying: false });
    const resolve = vi.fn(async () => ({
      resolved: { ...resolved(), ids: { ...resolved().ids, simkl: 9 } },
    }));
    await observeNowPlaying(
      { occurrenceId: 'occ-1', phase: 'start', state: state() },
      { candidates: [trakt.backend, simkl.backend], resolve },
    );
    expect(trakt.nowPlaying).toHaveBeenCalledTimes(1);
    expect(simkl.nowPlaying).not.toHaveBeenCalled();
  });

  it('skips a destination with no usable provider id', async () => {
    const { backend, nowPlaying } = destination('trakt');
    await observeNowPlaying(
      { occurrenceId: 'occ-1', phase: 'start', state: state() },
      {
        candidates: [backend],
        resolve: vi.fn(async () => ({
          resolved: { ...resolved(), ids: { anilist: 1 } },
        })),
      },
    );
    expect(nowPlaying).not.toHaveBeenCalled();
  });
});
