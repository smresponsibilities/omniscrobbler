import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Backend, MediaKind, ScrobbleEvent } from '../types';

const { store } = vi.hoisted(() => ({
  store: new Map<string, unknown>(),
}));

vi.mock('wxt/browser', async () => ({
  browser: {
    storage: (await import('../test/fake-storage')).fakeStorage(store),
  },
}));

import {
  CANCELLED_ERROR,
  HttpError,
  backoffMinutes,
  cancelEvent,
  delayFirstAttempt,
  drain,
  enqueue,
  isCancelledEvent,
  parseRetryAfter,
  queueSummary,
  queuedEvents,
} from './queue';

import { applicationLedger } from './ledger/runtime';
import {
  UNIT_NUMBER_REQUIRED,
  UNIT_REVIEW_REQUIRED,
  UNIT_RULES_KEY,
  type UnitRule,
} from './unit-rules';

let clock = 1_700_000_000_000;

function event(overrides: Partial<ScrobbleEvent> = {}): ScrobbleEvent {
  clock += 1000;
  return {
    id: `evt-${clock}`,
    state: {
      connectorId: 'generic-video',
      kind: 'movie',
      url: 'https://example.com',
      rawTitle: 'Some Movie',
      progress: 1,
      paused: false,
      capturedAt: clock,
    },
    status: 'queued',
    attempts: 0,
    delivered: {},
    createdAt: clock,
    ...overrides,
  };
}

function backend(
  id: string,
  supports: MediaKind[],
  impl: (event: ScrobbleEvent) => Promise<void>,
  disconnects: string[] = [],
): Backend {
  return {
    id,
    supports,
    isConnected: () => Promise.resolve(true),
    connect: () => Promise.reject(new Error('not implemented')),
    disconnect: () => {
      disconnects.push(id);
      return Promise.resolve();
    },
    search: () => Promise.reject(new Error('not implemented')),
    scrobble: impl,
  };
}

/** A backend that always succeeds; the callback's return value is irrelevant. */
const ok =
  (impl: (e: ScrobbleEvent) => unknown = () => undefined) =>
  async (e: ScrobbleEvent): Promise<void> => {
    impl(e);
  };

async function queue(): Promise<ScrobbleEvent[]> {
  return (store.get('queue') as ScrobbleEvent[] | undefined) ?? [];
}

/** The single event these tests expect in storage; a missing one should fail loudly. */
async function firstQueued(): Promise<ScrobbleEvent> {
  const [only] = await queue();
  if (!only) throw new Error('expected an event in the queue');
  return only;
}

beforeEach(() => {
  store.clear();
  store.set('settings', { undoWindowSeconds: 0 });
});

describe('enqueue', () => {
  it('appends to storage before any network call could happen', async () => {
    const first = event();
    await enqueue(first);
    expect((await queue()).map((e) => e.id)).toEqual([first.id]);
    await enqueue(event());
    expect(await queue()).toHaveLength(2);
  });

  it('does not duplicate an event with the same id already in the queue', async () => {
    const first = event({ id: 'same-id' });
    await enqueue(first);
    await enqueue({ ...first, attempts: 0 });
    expect(await queue()).toHaveLength(1);
  });
});

describe('destination episode conflict review', () => {
  const sourceRule: UnitRule = {
    hostname: 'example.com',
    title: 'Some Series',
    kind: 'show',
    sourceSeason: 1,
    targetSeason: 2,
    first: 40,
    last: 52,
    targetFirst: 1,
    destination: 'simkl',
    providerId: '456',
    createdAt: 1,
  };
  const show = () => {
    const row = event({ status: 'pending', resolutionPending: true });
    return {
      ...row,
      state: {
        ...row.state,
        kind: 'show' as const,
        rawTitle: 'Some Series',
        episode: 42,
        season: 1,
      },
    };
  };

  it('moves a mismatched capture to durable review and freezes the recovered mapping only after confirmation', async () => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    vi.stubGlobal('IDBKeyRange', IDBKeyRange);
    try {
      const row = show();
      store.set('history', [row]);
      store.set(UNIT_RULES_KEY, [sourceRule]);
      const ledger = await applicationLedger();
      const candidate = {
        ...row,
        destinationIds: ['simkl'],
        resolved: {
          kind: 'show' as const,
          title: 'Selected series',
          ids: { simkl: 123 },
          confidence: 1,
          source: 'user' as const,
        },
      };
      const required = await enqueue(candidate, 0, true, false, true);
      expect(required).toMatchObject({
        id: row.id,
        state: row.state,
        resolved: candidate.resolved,
        status: 'needs-confirmation',
        lastError: UNIT_REVIEW_REQUIRED,
        resolutionPending: false,
      });
      expect(await ledger.dueJobs(Number.MAX_SAFE_INTEGER)).toEqual([]);
      expect(await enqueue(candidate, 0, true, false, true)).toBeUndefined();
      expect((await ledger.getEvent(row.id))?.status).toBe('needs-confirmation');

      store.set(UNIT_RULES_KEY, [{ ...sourceRule, providerId: '123' }]);
      expect(await ledger.dueJobs(Number.MAX_SAFE_INTEGER)).toEqual([]);
      const recovered = await enqueue({ ...required!, status: 'queued' }, 0, true, true);
      expect(recovered).toMatchObject({
        status: 'queued',
        state: row.state,
        destinationUnits: { simkl: { episode: 3, season: 2, providerId: '123' } },
      });
      expect(recovered?.lastError).toBeUndefined();
      expect(await ledger.dueJobs(Number.MAX_SAFE_INTEGER)).toEqual([
        expect.objectContaining({ eventId: row.id, backendId: 'simkl' }),
      ]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each([6.5, 0, undefined])(
    'keeps unresolved episode %s local until an explicit destination mapping',
    async (episode) => {
      vi.stubGlobal('indexedDB', new IDBFactory());
      vi.stubGlobal('IDBKeyRange', IDBKeyRange);
      try {
        const initial = show();
        const row = {
          ...initial,
          state: { ...initial.state, kind: 'anime' as const, season: 0, episode },
        };
        store.set('history', [row]);
        const ledger = await applicationLedger();
        const candidate = {
          ...row,
          destinationIds: ['anilist'],
          resolved: {
            kind: 'anime' as const,
            title: 'A specific season',
            ids: { anilist: 7 },
            confidence: 1,
            source: 'user' as const,
          },
        };
        const reviewed = await enqueue(candidate, 0, true, false, true);
        expect(reviewed).toMatchObject({
          status: 'needs-confirmation',
          lastError: UNIT_NUMBER_REQUIRED,
          resolutionPending: false,
          state: row.state,
        });
        expect(await ledger.dueJobs(Number.MAX_SAFE_INTEGER)).toEqual([]);
        if (episode === undefined) return;
        store.set(UNIT_RULES_KEY, [
          {
            ...sourceRule,
            kind: 'anime',
            sourceSeason: 0,
            targetSeason: undefined,
            first: episode,
            last: episode,
            targetFirst: 7,
            destination: 'anilist',
            providerId: '7',
            createdAt: row.createdAt + 1,
          },
        ]);
        expect(await ledger.dueJobs(Number.MAX_SAFE_INTEGER)).toEqual([]);
        const accepted = await enqueue({ ...reviewed!, status: 'queued' }, 0, true, true);
        expect(accepted).toMatchObject({
          status: 'queued',
          state: row.state,
          destinationUnits: { anilist: { episode: 7, providerId: '7' } },
        });
        expect(await ledger.dueJobs(Number.MAX_SAFE_INTEGER)).toHaveLength(1);
      } finally {
        vi.unstubAllGlobals();
      }
    },
  );

  it('does not freeze a corrected rule from a stale explicit review snapshot', async () => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    vi.stubGlobal('IDBKeyRange', IDBKeyRange);
    try {
      const row = show();
      store.set('history', [row]);
      store.set(UNIT_RULES_KEY, [sourceRule]);
      const ledger = await applicationLedger();
      const candidate = {
        ...row,
        destinationIds: ['simkl'],
        resolved: {
          kind: 'show' as const,
          title: 'Specific show',
          ids: { simkl: 123 },
          confidence: 1,
          source: 'user' as const,
        },
      };
      const reviewed = await enqueue(candidate, 0, true, false, true);
      expect(reviewed?.lastError).toBe(UNIT_REVIEW_REQUIRED);
      store.set(UNIT_RULES_KEY, [
        { ...sourceRule, providerId: '123', createdAt: row.createdAt + 1 },
      ]);
      await ledger.mutate(row.id, (prior) => ({
        ...prior,
        event: { ...prior.event!, corrected: true, state: { ...row.state, episode: 43 } },
      }));
      expect(await enqueue({ ...reviewed!, status: 'queued' }, 0, true, true)).toBeUndefined();
      expect(await ledger.getEvent(row.id)).toMatchObject({
        status: 'needs-confirmation',
        corrected: true,
        state: { episode: 43 },
      });
      expect(await ledger.dueJobs(Number.MAX_SAFE_INTEGER)).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('does not overwrite a newer observed episode with stale conflict evidence', async () => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    vi.stubGlobal('IDBKeyRange', IDBKeyRange);
    try {
      const row = show();
      store.set('history', [row]);
      store.set(UNIT_RULES_KEY, [sourceRule]);
      const ledger = await applicationLedger();
      const old = {
        ...row,
        state: { ...row.state, episode: 41 },
        destinationIds: ['simkl'],
        resolved: {
          kind: 'show' as const,
          title: 'Old selection',
          ids: { simkl: 123 },
          confidence: 1,
          source: 'user' as const,
        },
      };
      expect(await enqueue(old, 0, true, false, true)).toBeUndefined();
      expect(await ledger.getEvent(row.id)).toMatchObject(row);
      expect(await ledger.dueJobs(Number.MAX_SAFE_INTEGER)).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('drain', () => {
  it('sends every queued event to every connected backend supporting its kind', async () => {
    const movie = event({ id: 'm1' });
    const manga = event({
      id: 'g1',
      state: { ...movie.state, kind: 'manga' },
    });
    await enqueue(movie);
    await enqueue(manga);
    const sent: string[] = [];
    const trakt = backend(
      'trakt',
      ['movie'],
      ok(() => sent.push('trakt')),
    );
    const kitsu = backend(
      'kitsu',
      ['anime', 'manga'],
      ok(() => sent.push('kitsu')),
    );
    await drain([trakt, kitsu]);
    expect(sent.sort()).toEqual(['kitsu', 'trakt']);
    // The manga event went nowhere beyond kitsu… actually kitsu took it; movie went to trakt.
    expect(await queue()).toHaveLength(0);
  });

  it('records per-backend outcomes and never re-sends a backend that already said ok', async () => {
    const e = event({ id: 'x1' });
    await enqueue(e);
    let calls = 0;
    const trakt = backend(
      'trakt',
      ['movie'],
      ok(() => void ++calls),
    );
    const flaky = backend('webhook', ['movie'], async () => {
      throw new HttpError(429, 'down');
    });
    await drain([trakt, flaky], clock);
    const stored = await firstQueued();
    expect(stored.delivered.trakt).toBe('ok');
    expect(stored.status).toBe('queued');
    // Later rounds, even after webhook recovers, never re-send to trakt.
    const recovered = backend('webhook', ['movie'], ok());
    await drain([trakt, recovered], clock + 10 * 60_000);
    expect(calls).toBe(1);
    // Fully delivered: out of the queue.
    expect(await queue()).toHaveLength(0);
  });

  it('backs off 1, 2, 4, … minutes between attempts and caps at six', async () => {
    const e = event({ id: 'f1' });
    await enqueue(e);
    const failing = backend('webhook', ['movie'], async () => {
      throw new HttpError(429, 'rate limited');
    });
    await drain([failing], clock);
    expect((await firstQueued()).attempts).toBe(1);
    expect((await firstQueued()).nextAttemptAt).toBe(clock + 1 * 60_000);

    // Too early: nothing happens.
    await drain([failing], clock + 30_000);
    expect((await firstQueued()).attempts).toBe(1);

    // Each later round runs exactly when the previous backoff expires.
    for (let attempt = 2; attempt <= 6; attempt++) {
      const due = (await firstQueued()).nextAttemptAt as number;
      await drain([failing], due);
      const stored = await firstQueued();
      expect(stored.attempts).toBe(attempt);
      if (attempt < 6) {
        expect(stored.nextAttemptAt).toBe(due + Math.pow(2, attempt - 1) * 60_000);
      } else {
        // Sixth attempt exhausted: failed, kept forever.
        expect(stored.status).toBe('failed');
      }
    }
    expect((await firstQueued()).status).toBe('failed');
    expect(await queue()).toHaveLength(1);
  });

  it('honours Retry-After seconds on a 429 instead of the regular ladder', async () => {
    const e = event({ id: 'r1' });
    await enqueue(e);
    const limited = backend('trakt', ['movie'], async () => {
      throw new HttpError(429, 'slow down', 90);
    });
    await drain([limited], clock);
    const stored = await firstQueued();
    expect(stored.nextAttemptAt).toBe(clock + 90_000);
    expect(backoffMinutes(3)).toBe(4); // ladder itself unchanged for non-429 paths
  });

  it('waits out the regular backoff step when Retry-After is shorter than it', async () => {
    await enqueue(event({ id: 'r2' }));
    const limited = backend('trakt', ['movie'], async () => {
      throw new HttpError(429, 'slow down', 5);
    });
    await drain([limited], clock);
    // A server may ask for five seconds; the ladder floor for the first retry is one minute,
    // and the queue never retries faster than the ladder allows.
    expect((await firstQueued()).nextAttemptAt).toBe(clock + 60_000);
  });

  it('marks the history copy as sent once every backend has taken the event', async () => {
    const e = event({ id: 'sent-1' });
    store.set('history', [e]);
    await enqueue(e);
    await drain([backend('trakt', ['movie'], ok())], clock);
    const [stored] = store.get('history') as ScrobbleEvent[];
    expect(stored?.status).toBe('sent');
    expect(stored?.delivered.trakt).toBe('ok');
    expect(await queue()).toHaveLength(0);
  });

  it('marks history copies in batch when multiple events complete in one drain', async () => {
    const e1 = event({ id: 'batch-1' });
    const e2 = event({ id: 'batch-2' });
    store.set('history', [e1, e2]);
    await enqueue(e1);
    await enqueue(e2);
    await drain([backend('trakt', ['movie'], ok())], clock);

    const history = (store.get('history') as ScrobbleEvent[]) ?? [];
    expect(history.find((x) => x.id === 'batch-1')?.status).toBe('sent');
    expect(history.find((x) => x.id === 'batch-2')?.status).toBe('sent');
    expect(await queue()).toHaveLength(0);
  });

  it('leaves the history copy queued while any backend is still behind', async () => {
    const e = event({ id: 'partial-1' });
    store.set('history', [e]);
    await enqueue(e);
    await drain(
      [
        backend('trakt', ['movie'], ok()),
        backend('webhook', ['movie'], async () => {
          throw new HttpError(429, 'down');
        }),
      ],
      clock,
    );
    const [stored] = store.get('history') as ScrobbleEvent[];
    expect(stored?.status).toBe('queued');
  });

  it('marks a backend disconnected on 401 and stops sending it events', async () => {
    const e1 = event({ id: 'a1' });
    const e2 = event({ id: 'a2' });
    await enqueue(e1);
    await enqueue(e2);
    const disconnects: string[] = [];
    const expired = backend(
      'anilist',
      ['movie'],
      async () => {
        throw new HttpError(401, 'token expired');
      },
      disconnects,
    );
    await drain([expired], clock);
    expect(disconnects).toEqual(['anilist']);
    // Both events marked the backend failed; neither will be re-sent to it after reconnect.
    expect((await queue()).every((e) => e.delivered.anilist === 'failed')).toBe(true);
  });

  it('leaves queued events alone when no backends are connected', async () => {
    await enqueue(event());
    await drain([], clock);
    expect(await queue()).toHaveLength(1);
  });

  it('exposes queued events without consuming them', async () => {
    const e = event();
    await enqueue(e);
    expect((await queuedEvents()).map((q) => q.id)).toEqual([e.id]);
    expect(await queue()).toHaveLength(1);
  });

  it('CS-037 fan-out: partial failure; each backend gets its own outcome, no duplicates', async () => {
    const e = event({ id: 'fanout-1' });
    await enqueue(e);

    const disconnects: string[] = [];
    const attempted: string[] = [];

    // A: succeeds immediately
    const a = backend(
      'a',
      ['movie'],
      ok(() => attempted.push('a')),
    );
    // B: returns 429 with Retry-After
    const b = backend(
      'b',
      ['movie'],
      async () => {
        attempted.push('b');
        throw new HttpError(429, 'slow down', 90);
      },
      disconnects,
    );
    // C: returns 401; credentials dead, disconnects
    const c = backend(
      'c',
      ['movie'],
      async () => {
        attempted.push('c');
        throw new HttpError(401, 'unauthorized');
      },
      disconnects,
    );
    // D: times out (generic error, not HttpError)
    const d = backend('d', ['movie'], async () => {
      attempted.push('d');
      throw new Error('timeout');
    });

    // First drain at clock: all four backends attempted
    await drain([a, b, c, d], clock);

    expect(attempted).toEqual(['a', 'b', 'c', 'd']);

    const stored = await firstQueued();
    expect(stored.delivered.a).toBe('ok');
    // B (429): not marked 'failed'; just scheduled for retry via nextAttemptAt
    expect(stored.delivered.b).toBeUndefined();
    expect(stored.nextAttemptAt).toBe(clock + 90_000);
    // C (401): marked 'failed' and disconnected
    expect(stored.delivered.c).toBe('failed');
    expect(disconnects).toEqual(['c']);
    // D (timeout): uncertain; not eligible for automatic retries.
    expect(stored.delivered.d).toBe('uncertain');
    expect(stored.attempts).toBe(1);

    // No duplicate in the queue; still exactly one entry for this event
    expect(await queue()).toHaveLength(1);

    // Drain again at the same clock: event not due yet (nextAttemptAt from 429),
    // so nothing is attempted.
    attempted.length = 0;
    await drain([a, b, c, d], clock);
    expect(attempted).toEqual([]);
    expect(stored.delivered.a).toBe('ok');
    expect(stored.delivered.c).toBe('failed');

    // Advance past B's Retry-At; only B is eligible.
    attempted.length = 0;
    await drain([a, b, c, d], clock + 90_000 + 1);
    expect(attempted).toContain('b');
    expect(attempted).not.toContain('d');
    // A still not re-sent (already 'ok')
    expect(attempted).not.toContain('a');
    // C still disconnected, not re-sent
    expect(attempted).not.toContain('c');
  });
});

describe('parseRetryAfter', () => {
  it('reads an integer seconds count', () => {
    expect(parseRetryAfter('120', 0)).toBe(120);
    expect(parseRetryAfter('0', 0)).toBe(0);
  });

  it('reads an HTTP-date into seconds from now, per RFC 7231', () => {
    const now = 1_700_000_000_000;
    const header = new Date(now + 90_000).toUTCString();
    expect(parseRetryAfter(header, now)).toBe(90);
  });

  it('treats a date already in the past as zero, not as a negative wait', () => {
    const now = 1_700_000_000_000;
    expect(parseRetryAfter(new Date(now - 10_000).toUTCString(), now)).toBe(0);
  });

  it('returns undefined for a missing or unparseable header', () => {
    expect(parseRetryAfter(null, 0)).toBeUndefined();
    expect(parseRetryAfter('', 0)).toBeUndefined();
    expect(parseRetryAfter('soon-ish', 0)).toBeUndefined();
    expect(parseRetryAfter('-5', 0)).toBeUndefined();
  });
});

describe('isCancelledEvent', () => {
  it('is true only for a failed event whose lastError is the cancel marker', () => {
    expect(isCancelledEvent({ status: 'failed', lastError: CANCELLED_ERROR })).toBe(true);
    expect(isCancelledEvent({ status: 'failed', lastError: 'connection reset' })).toBe(false);
    expect(isCancelledEvent({ status: 'failed' })).toBe(false);
    expect(isCancelledEvent({ status: 'queued', lastError: CANCELLED_ERROR })).toBe(false);
    expect(isCancelledEvent({ status: 'sent', lastError: CANCELLED_ERROR })).toBe(false);
  });
});

describe('queueSummary', () => {
  it('counts queued and failed events separately', () => {
    const summary = queueSummary([
      event(),
      event(),
      event({ status: 'failed' }),
      event({ status: 'sent' }),
    ]);
    expect(summary.pending).toBe(2);
    expect(summary.failed).toBe(1);
  });

  it('reports the earliest time the next attempt is allowed', () => {
    const summary = queueSummary([event({ nextAttemptAt: 5000 }), event({ nextAttemptAt: 2000 })]);
    expect(summary.nextAttemptAt).toBe(2000);
  });

  it('leaves nextAttemptAt undefined when nothing is waiting on a clock', () => {
    expect(queueSummary([event()]).nextAttemptAt).toBeUndefined();
    expect(queueSummary([event({ status: 'failed', nextAttemptAt: 5000 })]).nextAttemptAt).toBe(
      undefined,
    );
  });

  it('excludes user-cancelled events from the failed count', () => {
    const summary = queueSummary([
      event({ status: 'failed', lastError: CANCELLED_ERROR }),
      event({ status: 'failed', lastError: 'backend timed out' }),
      event(),
    ]);
    expect(summary.failed).toBe(1);
    expect(summary.pending).toBe(1);
  });

  it('all is zeroes for an empty queue', () => {
    expect(queueSummary([])).toEqual({ pending: 0, failed: 0, nextAttemptAt: undefined });
  });
});

describe('retryEvent', () => {
  it('resets a failed event to queued, clears attempts and nextAttemptAt, and preserves delivered', async () => {
    const e = event({
      id: 'failed-1',
      status: 'failed',
      attempts: 6,
      nextAttemptAt: clock + 100_000,
      delivered: { trakt: 'ok' },
      lastError: 'webhook timeout',
    });
    store.set('queue', [e]);
    store.set('history', [e]);

    const { retryEvent } = await import('./queue');
    const retried = await retryEvent('failed-1');
    expect(retried).toBe(true);

    const queued = await firstQueued();
    expect(queued.status).toBe('queued');
    expect(queued.attempts).toBe(0);
    expect(queued.nextAttemptAt).toBeUndefined();
    expect(queued.delivered).toEqual({ trakt: 'ok' });
    expect(queued.lastError).toBeUndefined();

    // History copy updated in step
    const [hist] = store.get('history') as ScrobbleEvent[];
    expect(hist?.status).toBe('queued');
    expect(hist?.lastError).toBeUndefined();

    // After retryEvent, draining sends only to backends not yet ok
    const called: string[] = [];
    const trakt = backend(
      'trakt',
      ['movie'],
      ok(() => called.push('trakt')),
    );
    const webhook = backend(
      'webhook',
      ['movie'],
      ok(() => called.push('webhook')),
    );

    await drain([trakt, webhook], clock);
    expect(called).toEqual(['webhook']);
    expect(called).not.toContain('trakt');
    expect(await queue()).toHaveLength(0);
  });
});

describe('undo window and cancelEvent (CS-078)', () => {
  it('delayFirstAttempt applies undo window delay to nextAttemptAt and blocks early drain', async () => {
    const e = event({ id: 'undo-1' });
    delete e.nextAttemptAt;
    const before = Date.now();
    await enqueue(e, 5000);
    expect(await delayFirstAttempt([e])).toBeGreaterThan(0);

    const [queued] = await queue();
    expect(queued?.nextAttemptAt).toBeGreaterThanOrEqual(before + 5000 - 50);

    // Drain before window elapses skips the event
    const called: string[] = [];
    const trakt = backend(
      'trakt',
      ['movie'],
      ok(() => called.push('trakt')),
    );
    await drain([trakt], before + 1000);
    expect(called).toHaveLength(0);
    expect(await queue()).toHaveLength(1);
  });

  it('cancelEvent removes queued event before delivery', async () => {
    const e = event({ id: 'undo-2' });
    await enqueue(e);
    store.set('history', [e]);

    const cancelled = await cancelEvent('undo-2');
    expect(cancelled).toBe(true);

    const q = await queue();
    expect(q.find((x) => x.id === 'undo-2')).toBeUndefined();

    const hist = (store.get('history') as ScrobbleEvent[]) ?? [];
    expect(hist.find((x) => x.id === 'undo-2')?.status).toBe('failed');
  });

  it('cancelEvent refuses to cancel after a backend has taken the event', async () => {
    const e = event({
      id: 'undo-3',
      delivered: { trakt: 'ok' },
    });
    store.set('queue', [e]);

    const cancelled = await cancelEvent('undo-3');
    expect(cancelled).toBe(false);

    const q = await queue();
    expect(q.find((x) => x.id === 'undo-3')).toBeDefined();
  });

  it('preserves an event enqueued concurrently while drain is in-flight', async () => {
    const e1 = event({ id: 'in-flight-1' });
    const e2 = event({ id: 'concurrent-2' });
    await enqueue(e1);

    const slowBackend = backend('trakt', ['movie'], async () => {
      // Simulate concurrent scrobble arrival during delivery I/O
      await enqueue(e2);
    });

    await drain([slowBackend], clock);

    // e1 was delivered and cleared, e2 MUST be in the queue
    const q = await queue();
    expect(q.map((x) => x.id)).toEqual(['concurrent-2']);
  });

  it('refuses a cancellation after dispatch and retains the uncertain outcome', async () => {
    const e1 = event({ id: 'cancel-during-drain' });
    await enqueue(e1);
    store.set('history', [e1]);
    const slowBackend = backend('trakt', ['movie'], async () => {
      expect(await cancelEvent('cancel-during-drain')).toBe(false);
      throw new TypeError('network down');
    });
    await drain([slowBackend], clock);
    expect(await firstQueued()).toMatchObject({
      status: 'failed',
      delivered: { trakt: 'uncertain' },
    });
    expect((store.get('history') as ScrobbleEvent[])[0]?.delivered.trakt).toBe('uncertain');
  });

  it('drain delivers delayed events immediately when force is true (sync-now)', async () => {
    const e = event({ id: 'force-1' });
    delete e.nextAttemptAt;
    await enqueue(e, 15_000);
    const now = Date.now();

    const called: string[] = [];
    const webhook = backend(
      'webhook',
      ['movie'],
      ok(() => called.push('webhook')),
    );

    await drain([webhook], now + 100, { force: true });
    expect(called).toEqual(['webhook']);
    expect(await queue()).toHaveLength(0);
  });

  it('cancelEvent marks a local-only pending history event as cancelled when queue is empty', async () => {
    const e = event({ id: 'local-pending-1', status: 'pending', delivered: {} });
    store.set('history', [e]);

    const cancelled = await cancelEvent('local-pending-1');
    expect(cancelled).toBe(true);

    const hist = (store.get('history') as ScrobbleEvent[]) ?? [];
    expect(hist.find((x) => x.id === 'local-pending-1')?.status).toBe('failed');
    expect(hist.find((x) => x.id === 'local-pending-1')?.lastError).toBe('Cancelled by user');
  });
});

describe('DEF-021 queue delivery boundary (mocked Hardcover contract-shape verification)', () => {
  it.each(['preflight-timeout', 'preflight-503', 'mutation-timeout', 'mutation-503', 'capacity'])(
    'classifies %s without replaying ambiguous writes or capacity errors',
    async (failure) => {
      const { createHardcover, HARDCOVER_TOKEN_KEY } = await import('../backends/hardcover');
      store.set(HARDCOVER_TOKEN_KEY, { token: 'fixture' });
      const e = event();
      e.state.kind = 'novel';
      e.resolved = {
        kind: 'novel',
        title: 'Fixture',
        ids: { hardcover: 1042 },
        confidence: 1,
        source: 'cache',
      };
      const transport = vi.fn(async (_url: string | URL, init?: RequestInit) => {
        const { query } = JSON.parse(String(init?.body));
        if (failure === 'capacity') {
          return new Response(JSON.stringify({ errors: ['request_exceeds_capacity'] }), {
            status: 403,
          });
        }
        if (!/mutation\s/i.test(query) && failure.startsWith('mutation')) {
          return new Response(JSON.stringify({ data: { me: [{ id: 7 }], user_books: [] } }), {
            status: 200,
          });
        }
        if (failure.endsWith('timeout')) throw new DOMException('Fixture deadline', 'AbortError');
        return new Response('{}', { status: 503 });
      });
      await enqueue(e);
      store.set('history', [e]);
      const adapter = createHardcover({ fetchImpl: transport });
      await drain([adapter], clock);
      const stored = await firstQueued();
      if (failure.startsWith('preflight')) {
        expect(stored.delivered.hardcover).toBeUndefined();
        expect(stored.backendRetry?.hardcover?.nextAttemptAt).toBe(clock + 60_000);
        expect(transport).toHaveBeenCalledTimes(1);
      } else {
        expect(stored.delivered.hardcover).toBe(failure === 'capacity' ? 'failed' : 'uncertain');
        expect(stored.backendRetry?.hardcover?.nextAttemptAt).toBeUndefined();
        expect(store.has(HARDCOVER_TOKEN_KEY)).toBe(true);
        const count = transport.mock.calls.length;
        await drain([adapter], clock + 120_000);
        expect(transport).toHaveBeenCalledTimes(count);
      }
    },
  );
});
