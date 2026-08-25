import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Backend, MediaKind, ScrobbleEvent } from '../types';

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

import { HttpError, backoffMinutes, drain, enqueue, queuedEvents } from './queue';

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

const ok = (impl: (e: ScrobbleEvent) => Promise<void> = () => Promise.resolve()) => impl;

async function queue(): Promise<ScrobbleEvent[]> {
  return (store.get('queue') as ScrobbleEvent[] | undefined) ?? [];
}

beforeEach(() => store.clear());

describe('enqueue', () => {
  it('appends to storage before any network call could happen', async () => {
    const first = event();
    await enqueue(first);
    expect((await queue()).map((e) => e.id)).toEqual([first.id]);
    await enqueue(event());
    expect(await queue()).toHaveLength(2);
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
      throw new Error('down');
    });
    await drain([trakt, flaky], clock);
    const [stored] = await queue();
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
      throw new Error('network down');
    });
    await drain([failing], clock);
    expect((await queue())[0].attempts).toBe(1);
    expect((await queue())[0].nextAttemptAt).toBe(clock + 1 * 60_000);

    // Too early: nothing happens.
    await drain([failing], clock + 30_000);
    expect((await queue())[0].attempts).toBe(1);

    // Each later round runs exactly when the previous backoff expires.
    for (let attempt = 2; attempt <= 6; attempt++) {
      const due = (await queue())[0].nextAttemptAt as number;
      await drain([failing], due);
      const stored = (await queue())[0];
      expect(stored.attempts).toBe(attempt);
      if (attempt < 6) {
        expect(stored.nextAttemptAt).toBe(due + Math.pow(2, attempt - 1) * 60_000);
      } else {
        // Sixth attempt exhausted: failed, kept forever.
        expect(stored.status).toBe('failed');
      }
    }
    expect((await queue())[0].status).toBe('failed');
    expect(await queue()).toHaveLength(1);
  });

  it('honours Retry-After seconds on a 429 instead of the regular ladder', async () => {
    const e = event({ id: 'r1' });
    await enqueue(e);
    const limited = backend('trakt', ['movie'], async () => {
      throw new HttpError(429, 'slow down', 90);
    });
    await drain([limited], clock);
    const stored = (await queue())[0];
    expect(stored.nextAttemptAt - clock).toBe(90_000);
    expect(backoffMinutes(3)).toBe(4); // ladder itself unchanged for non-429 paths
  });

  it('marks a backend disconnected on 401/403 and stops sending it events', async () => {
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
});
