// Tests for files directly under src/entrypoints/ must live in this subdirectory: WXT's
// entrypoint scanner treats every bare *.ts there as an "unlisted-script" entrypoint and
// would bundle this test into the extension.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Connector, MediaState } from '../../types';
import { parseHTML } from 'linkedom';
import { readMangaDexState } from '../../connectors/mangadex';
import { validMediaState } from '../../core/message-boundary';
import type { DocumentLike } from '../../connectors/generic-reading';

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

import {
  createDynamicConnector,
  formatToastDetail,
  posterTextFor,
  startHeartbeats,
} from '../scrobbler.content';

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
  const scrollHandlers: Array<() => void> = [];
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
    onScroll: (cb) => {
      scrollHandlers.push(cb);
      return () => {
        const index = scrollHandlers.indexOf(cb);
        if (index >= 0) scrollHandlers.splice(index, 1);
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
    fireScroll() {
      for (const cb of scrollHandlers.slice()) cb();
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

describe('MangaDex SPA reader heartbeat', () => {
  it('recovers from a series route and loading shell into the saved oneshot reader shape', () => {
    const { document } = parseHTML(
      '<html><head><title>MangaDex</title></head><body></body></html>',
    );
    let url = 'https://mangadex.org/title/2490ecf4-0eee-4349-8752-de63262d50e4/haru-no-umebi';
    const sent: MediaState[] = [];
    const connector = createDynamicConnector(() => ({
      id: 'mangadex',
      kind: 'manga',
      matches: [],
      read: () => readMangaDexState(document as unknown as DocumentLike, url, Date.now(), 0),
    }));
    const stop = startHeartbeats({
      connector,
      send: (sample) => sent.push(sample),
      isHidden: () => false,
      onVisibilityChange: () => () => {},
      immediate: true,
    });
    try {
      expect(sent).toEqual([]);
      url = 'https://mangadex.org/chapter/88c830d7-2892-45a5-9e8c-b26ce590d605';
      vi.advanceTimersByTime(10000);
      expect(sent).toEqual([]);
      document.title = '1 | Oneshot - Haru no Umebi - MangaDex';
      document.body.innerHTML =
        '<div class="md--reader-header"><a class="reader--header-manga">Haru no Umebi</a><div class="reader--meta chapter">Oneshot</div><div class="reader--meta page">Pg. 1 / 79</div></div><div class="md--reader-pages"><div class="md--page"><img src="blob:https://mangadex.org/page"></div></div>';
      vi.advanceTimersByTime(10000);
      expect(sent).toHaveLength(1);
      expect(validMediaState(sent[0])).toBe(true);
      expect(sent[0]).toMatchObject({
        kind: 'manga',
        connectorId: 'mangadex',
        rawTitle: 'Haru no Umebi - Oneshot',
        progress: 1 / 79,
        paused: false,
      });
      expect(sent[0]?.chapter).toBeUndefined();
      document.querySelector('.reader--meta.page')!.textContent = 'Pg. 2 / 79';
      vi.advanceTimersByTime(10000);
      expect(sent[1]?.progress).toBe(2 / 79);
      expect(sent[1]?.rawTitle).toBe(sent[0]?.rawTitle);
    } finally {
      stop();
    }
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

  it('suspends polling while the tab remains hidden past five minutes', () => {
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

  it('keeps sampling a playing video in a hidden tab past five minutes', () => {
    const video = { ...state('Background video'), duration: 3600 };
    const h = harness({ reads: Array.from({ length: 40 }, () => video) });
    h.setHidden(true);
    vi.advanceTimersByTime(360_000);
    expect(h.sent.length).toBeGreaterThan(30);
    h.stop();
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
    // the next one, past the limit, suspends polling until visibility resumes.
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

  it('coalesces a burst of scroll events into one evaluation after 400ms', () => {
    const h = harness({ reads: [state('scrolled')] });
    const before = h.readCalls();

    h.fireScroll();
    h.fireScroll();
    h.fireScroll();
    vi.advanceTimersByTime(399);
    expect(h.readCalls()).toBe(before);

    vi.advanceTimersByTime(1);
    expect(h.readCalls()).toBe(before + 1);
    expect(h.sent.map((s) => s.rawTitle)).toEqual(['scrolled']);
  });

  it('trails every new burst: a scroll inside the window does not double-evaluate', () => {
    const h = harness({ reads: [state('burst-1'), state('burst-2')] });
    const before = h.readCalls();

    h.fireScroll();
    vi.advanceTimersByTime(399);
    expect(h.readCalls()).toBe(before);

    // A second scroll inside the still-open window is coalesced into the same flush.
    h.fireScroll();
    vi.advanceTimersByTime(1);
    expect(h.readCalls()).toBe(before + 1);

    // A later, separate burst evaluates again.
    h.fireScroll();
    vi.advanceTimersByTime(400);
    expect(h.readCalls()).toBe(before + 2);
    expect(h.sent.map((s) => s.rawTitle)).toEqual(['burst-1', 'burst-2']);
  });

  it('drops the pending scroll evaluation when stopped and unsubscribes the listener', () => {
    const h = harness();
    const before = h.readCalls();
    h.fireScroll();
    h.stop();
    vi.advanceTimersByTime(400);
    expect(h.readCalls()).toBe(before);
    h.fireScroll(); // handler list was emptied by stop
    vi.advanceTimersByTime(400);
    expect(h.readCalls()).toBe(before);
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

  it('supports immediate initial tick when immediate option is true', () => {
    const sent: MediaState[] = [];
    startHeartbeats({
      connector: {
        id: 'imm',
        kind: 'movie',
        matches: [],
        read: () => state('first'),
      },
      send: (s) => sent.push(s),
      isHidden: () => false,
      onVisibilityChange: () => () => {},
      immediate: true,
    });
    expect(sent.map((s) => s.rawTitle)).toEqual(['first']);
  });
});

describe('createDynamicConnector', () => {
  it('re-picks on every read so late-mounting video or SPA nav switches connectors', () => {
    let current: Connector | null = null;
    const dynamic = createDynamicConnector(() => current);
    expect(dynamic.read()).toBeNull();

    current = {
      id: 'generic-reading',
      kind: 'novel',
      matches: [],
      read: () => ({ ...state('Loading...'), connectorId: 'generic-reading', kind: 'novel' }),
    };
    expect(dynamic.read()?.connectorId).toBe('generic-reading');

    current = {
      id: 'generic-video',
      kind: 'movie',
      matches: [],
      read: () => ({ ...state('Real Video'), connectorId: 'generic-video', kind: 'movie' }),
    };
    expect(dynamic.read()?.connectorId).toBe('generic-video');
  });
});

describe('cover stamps on the page toast', () => {
  it.each([
    ['manga', 'mangadex', 'Manga'],
    ['novel', 'royal-road', 'Novel'],
    ['anime', 'crunchyroll', 'Anime'],
    ['show', 'netflix', 'Series'],
    ['movie', 'youtube', 'Video'],
    ['movie', 'netflix', 'Film'],
  ] as const)('labels %s via %s as %s', (kind, connectorId, expected) => {
    expect(posterTextFor({ ...state('Title'), kind, connectorId })).toBe(expected);
  });
});

describe('formatToastDetail', () => {
  it('describes the position without any percent sign', () => {
    expect(
      formatToastDetail({
        ...state('Show'),
        kind: 'anime',
        season: 1,
        episode: 12,
        progress: 0.108,
      }),
    ).toBe('anime · S1E12');
    expect(
      formatToastDetail({
        ...state('Manga'),
        kind: 'manga',
        chapter: 4,
        progress: 0.45,
      }),
    ).toBe('manga · Ch 4');
  });

  it('never emits a percent sign for any kind or progress value', () => {
    for (const kind of ['movie', 'show', 'anime', 'manga', 'novel'] as const) {
      expect(formatToastDetail({ ...state('X'), kind, progress: 0.69 })).not.toContain('%');
    }
  });

  it('omits the position when the state has none', () => {
    expect(formatToastDetail(state('Film'))).toBe('movie');
  });
});

describe('DEF-026 heartbeat lifecycle', () => {
  it('resumes once when the tab becomes visible after six hidden minutes', () => {
    const h = harness();
    try {
      h.setHidden(true);
      vi.advanceTimersByTime(360_000);
      const before = h.readCalls();
      h.setHidden(false);
      expect(h.readCalls()).toBe(before + 1);
      vi.advanceTimersByTime(10_000);
      expect(h.readCalls()).toBe(before + 2);
    } finally {
      h.stop();
    }
  });

  it('does not send reading dwell heartbeats while hidden', () => {
    const reading = { ...state('chapter'), kind: 'novel' as const, progress: 1 };
    const h = harness({ reads: [reading, reading, reading, reading] });
    try {
      h.setHidden(true);
      vi.advanceTimersByTime(20_000);
      expect(h.sent.filter((sample) => !sample.paused)).toHaveLength(0);
    } finally {
      h.stop();
    }
  });

  it('explicit teardown is idempotent and prevents subsequent scroll or visibility reads', () => {
    const h = harness({ reads: [state('stale')] });
    h.fireScroll();
    h.stop();
    h.stop();
    h.fireVisibilityChange();
    h.fireScroll();
    vi.advanceTimersByTime(60_000);
    expect(h.sent).toEqual([]);
  });
});
