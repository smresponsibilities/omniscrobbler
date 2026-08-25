// Tests for files directly under src/entrypoints/ must live in this subdirectory: WXT's
// entrypoint scanner treats every bare *.ts there as an "unlisted-script" entrypoint and
// would bundle this test into the extension.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Connector, MediaState } from '../../types';

const { captured } = vi.hoisted(() => ({
  captured: { def: undefined as { registration?: string; main?: () => void } | undefined },
}));

vi.hoisted(() => {
  (globalThis as unknown as Record<string, unknown>).defineContentScript = (def: {
    registration?: string;
    main?: () => void;
  }) => {
    captured.def = def;
  };
});

vi.mock('wxt/browser', () => ({
  browser: {
    runtime: {
      sendMessage: vi.fn(async () => undefined),
    },
  },
}));

import { startHeartbeats } from '../scrobbler.content';

function state(id: string): MediaState {
  return {
    connectorId: 'generic-video',
    kind: 'movie',
    url: 'https://example.com/watch',
    rawTitle: id,
    progress: 0.5,
    paused: false,
    capturedAt: 0,
  };
}

interface HarnessOptions {
  reads?: Array<MediaState | null | Error>;
}

function harness(opts: HarnessOptions = {}) {
  const queue = [...(opts.reads ?? [])];
  let readCalls = 0;
  const sent: MediaState[] = [];
  const errors: unknown[] = [];
  const visibilityHandlers: Array<() => void> = [];
  const connector: Connector = {
    id: 'fake',
    kind: 'movie',
    matches: [],
    read() {
      readCalls += 1;
      const next = queue.shift();
      if (next instanceof Error) throw next;
      return next ?? null;
    },
  };

  let hidden = false;
  const stop = startHeartbeats({
    connector,
    send: (s) => sent.push(s),
    isHidden: () => hidden,
    onVisibilityChange: (cb) => {
      visibilityHandlers.push(cb);
      return () => {
        const index = visibilityHandlers.indexOf(cb);
        if (index >= 0) visibilityHandlers.splice(index, 1);
      };
    },
    onError: (e) => errors.push(e),
  });

  return {
    sent,
    errors,
    stop,
    readCalls: () => readCalls,
    setHidden(next: boolean) {
      hidden = next;
      // Handlers may unsubscribe during dispatch; iterate over a snapshot.
      for (const cb of visibilityHandlers.slice()) cb();
    },
    fireVisibilityChange() {
      for (const cb of visibilityHandlers.slice()) cb();
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('content script registration', () => {
  it('declares a runtime-registered content script', () => {
    expect(captured.def?.registration).toBe('runtime');
    expect(typeof captured.def?.main).toBe('function');
  });
});

describe('startHeartbeats', () => {
  it('reads every 10 seconds and sends only non-null states', () => {
    const h = harness({ reads: [state('a'), null, state('b')] });
    vi.advanceTimersByTime(10_000);
    expect(h.sent.map((s) => s.rawTitle)).toEqual(['a']);
    vi.advanceTimersByTime(10_000);
    expect(h.sent).toHaveLength(1);
    vi.advanceTimersByTime(10_000);
    expect(h.sent.map((s) => s.rawTitle)).toEqual(['a', 'b']);
  });

  it('keeps heartbeating after read() throws and logs each failure once', () => {
    const boom = new Error('boom');
    const h = harness({ reads: [boom, state('ok'), boom, state('fine')] });
    vi.advanceTimersByTime(10_000);
    expect(h.errors).toEqual([boom]);
    vi.advanceTimersByTime(10_000);
    expect(h.sent.map((s) => s.rawTitle)).toEqual(['ok']);
    vi.advanceTimersByTime(20_000);
    expect(h.sent.map((s) => s.rawTitle)).toEqual(['ok', 'fine']);
  });

  it('reports failures through console.error when no onError hook is given', () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    startHeartbeats({
      connector: {
        id: 'throwing',
        kind: 'movie',
        matches: [],
        read() {
          throw new Error('boom');
        },
      },
      send: () => {},
      isHidden: () => false,
      onVisibilityChange: () => () => {},
    });
    vi.advanceTimersByTime(10_000);
    expect(consoleSpy).toHaveBeenCalledTimes(1);
    consoleSpy.mockRestore();
  });

  it('stops the interval for good once hidden passes five minutes', () => {
    const h = harness();
    h.setHidden(true);

    vi.advanceTimersByTime(300_000);
    const readsAtFiveMinutes = h.readCalls();
    expect(readsAtFiveMinutes).toBeGreaterThan(0);

    vi.advanceTimersByTime(10_000);
    const readsAfterLimit = h.readCalls();
    expect(readsAfterLimit).toBe(readsAtFiveMinutes);

    vi.advanceTimersByTime(600_000);
    expect(h.readCalls()).toBe(readsAfterLimit);
  });

  it('resets the hidden clock when the document becomes visible again', () => {
    const h = harness();
    h.setHidden(true);
    vi.advanceTimersByTime(290_000);
    h.setHidden(false);
    vi.advanceTimersByTime(290_000);
    h.setHidden(true);
    vi.advanceTimersByTime(290_000);
    const readsSoFar = h.readCalls();

    // The tick landing exactly on the five-minute mark still reads ("more than" is strict);
    // the next one, past the limit, stops the engine for good.
    vi.advanceTimersByTime(600_000);
    const readsAtStop = h.readCalls();
    expect(readsAtStop).toBe(readsSoFar + 1);

    vi.advanceTimersByTime(600_000);
    expect(h.readCalls()).toBe(readsAtStop);
  });

  it('reads immediately on a visibilitychange event', () => {
    const h = harness({ reads: [state('wake')] });
    const before = h.readCalls();
    h.fireVisibilityChange();
    expect(h.readCalls()).toBe(before + 1);
    expect(h.sent.map((s) => s.rawTitle)).toEqual(['wake']);
  });

  it('unsubscribes from visibilitychange when stopped', () => {
    const h = harness();
    const before = h.readCalls();
    h.stop();
    h.fireVisibilityChange();
    expect(h.readCalls()).toBe(before);
    vi.advanceTimersByTime(60_000);
    expect(h.readCalls()).toBe(before);
  });
});
