import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Backend, ScrobbleEvent } from '../types';
import {
  CANCELLED_ERROR,
  HttpError,
  cancelEvent,
  drain,
  enqueue,
  queueSummary,
  retryEvent,
} from './queue';
import { clearHistory, correctHistoryEntry, deleteHistoryEntry } from './history';
import { exportStore, importStore } from './backup';
import { get } from './storage';

const { store, fault } = vi.hoisted(() => ({
  store: new Map<string, unknown>(),
  fault: { history: false, queue: false },
}));
vi.mock('wxt/browser', async () => ({
  browser: {
    storage: (await import('../test/fake-storage')).fakeStorage(store, {
      beforeSet: (entries) => {
        if (fault.history && 'history' in entries) throw new Error('fixture history write failure');
        if (fault.queue && 'queue' in entries) throw new Error('fixture queue write failure');
      },
    }),
  },
}));

const NOW = 1_800_000_000_000;
function event(id = 'one', extra: Partial<ScrobbleEvent> = {}): ScrobbleEvent {
  return {
    id,
    createdAt: NOW,
    status: 'queued',
    attempts: 0,
    delivered: {},
    state: {
      connectorId: 'fixture',
      kind: 'movie',
      rawTitle: id,
      url: 'https://example.com/watch',
      progress: 1,
      paused: false,
      capturedAt: NOW,
    },
    ...extra,
  };
}
function backend(id: string) {
  const send = vi.fn<Backend['scrobble']>().mockResolvedValue(undefined);
  const disconnect = vi.fn(async () => {});
  const adapter: Backend = {
    id,
    supports: ['movie'],
    isConnected: async () => true,
    connect: async () => {},
    disconnect,
    search: async () => [],
    scrobble: send,
  };
  return { adapter, send, disconnect };
}
function seed(...events: ScrobbleEvent[]) {
  store.set('queue', structuredClone(events));
  store.set('history', structuredClone(events));
}
async function queued(id = 'one') {
  return (await get('queue'))?.find((e) => e.id === id);
}
async function history(id = 'one') {
  return (await get('history'))?.find((e) => e.id === id);
}
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

beforeEach(() => {
  store.clear();
  fault.history = false;
  fault.queue = false;
  store.set('settings', { undoWindowSeconds: 0 });
});

describe('CS-094 durable delivery', () => {
  it('persists partial success when another destination already failed', async () => {
    seed(event('one', { delivered: { b: 'failed' } }));
    const a = backend('a'),
      b = backend('b');
    await drain([a.adapter, b.adapter], NOW);
    expect(await queued()).toMatchObject({ status: 'failed', delivered: { a: 'ok', b: 'failed' } });
    expect(await history()).toMatchObject({
      status: 'failed',
      delivered: { a: 'ok', b: 'failed' },
    });
    await drain([a.adapter, b.adapter], NOW + 600_000);
    expect(a.send).toHaveBeenCalledTimes(1);
    expect(b.send).not.toHaveBeenCalled();
  });

  it('claims before dispatch and refuses overlapping drains', async () => {
    seed(event());
    const a = backend('a');
    const started = deferred(),
      release = deferred();
    a.send.mockImplementation(async () => {
      started.resolve();
      await release.promise;
    });
    const first = drain([a.adapter], NOW);
    await started.promise;
    try {
      expect((await queued())?.delivered.a).toBe('inflight');
      await drain([a.adapter], NOW);
      expect(a.send).toHaveBeenCalledTimes(1);
    } finally {
      release.resolve();
      await first;
    }
    expect((await history())?.delivered.a).toBe('ok');
  });

  it('turns an orphan claim into uncertainty even with no connected backend', async () => {
    seed(event('one', { delivered: { a: 'inflight' } }));
    const a = backend('a');
    await drain([], NOW);
    expect(await queued()).toMatchObject({ status: 'failed', delivered: { a: 'uncertain' } });
    expect(await history()).toMatchObject({ delivered: { a: 'uncertain' } });
    await drain([a.adapter], NOW + 999_000);
    expect(a.send).not.toHaveBeenCalled();
  });

  it.each([
    new DOMException('timeout', 'AbortError'),
    new TypeError('transport drop'),
    new HttpError(504, 'gateway timeout'),
  ])('holds unknown outcome %s without an automatic retry', async (error) => {
    seed(event());
    const a = backend('a');
    a.send.mockRejectedValueOnce(error);
    await drain([a.adapter], NOW);
    expect(await history()).toMatchObject({ status: 'failed', delivered: { a: 'uncertain' } });
    await drain([a.adapter], NOW + 600_000, { force: true });
    expect(a.send).toHaveBeenCalledTimes(1);
  });

  it('repairs a failed history projection without repeating an accepted request', async () => {
    seed(event());
    const a = backend('a');
    a.send.mockImplementationOnce(async () => {
      fault.history = true;
    });
    await expect(drain([a.adapter], NOW)).rejects.toThrow();
    fault.history = false;
    await drain([a.adapter], NOW + 60_000);
    expect(a.send).toHaveBeenCalledTimes(1);
    expect(await history()).toMatchObject({ status: 'sent', delivered: { a: 'ok' } });
  });

  it('does not disconnect on a generic 403 and settles 401 immediately', async () => {
    seed(event());
    const a = backend('a'),
      b = backend('b');
    a.send.mockRejectedValueOnce(new HttpError(403, 'request_exceeds_capacity', 120));
    b.send.mockRejectedValueOnce(new HttpError(401, 'expired'));
    await drain([a.adapter, b.adapter], NOW);
    expect(a.disconnect).not.toHaveBeenCalled();
    expect(b.disconnect).toHaveBeenCalledTimes(1);
    expect(await queued()).toMatchObject({
      delivered: { b: 'failed' },
      nextAttemptAt: NOW + 120_000,
    });
    await drain([a.adapter], NOW + 120_000);
    expect(await history()).toMatchObject({
      status: 'failed',
      delivered: { a: 'ok', b: 'failed' },
    });
  });

  it('settles a single auth failure and retries only the missing receipt', async () => {
    seed(event('one', { delivered: { a: 'ok' } }));
    const a = backend('a'),
      b = backend('b');
    b.send.mockRejectedValueOnce(new HttpError(401, 'expired'));
    await drain([a.adapter, b.adapter], NOW);
    expect(await history()).toMatchObject({
      status: 'failed',
      delivered: { a: 'ok', b: 'failed' },
    });
    expect(await retryEvent('one')).toBe(true);
    await drain([a.adapter, b.adapter], NOW + 1000);
    expect(a.send).not.toHaveBeenCalled();
    expect(b.send).toHaveBeenCalledTimes(2);
    expect(await history()).toMatchObject({ status: 'sent', delivered: { a: 'ok', b: 'ok' } });
  });

  it('keeps retry clocks independent and does not bypass Retry-After with force', async () => {
    seed(event());
    const a = backend('a'),
      b = backend('b');
    a.send.mockRejectedValueOnce(new HttpError(429, 'limited', 600));
    b.send.mockRejectedValueOnce(new HttpError(429, 'limited'));
    await drain([a.adapter, b.adapter], NOW);
    expect((await queued())?.nextAttemptAt).toBe(NOW + 60_000);
    await drain([a.adapter, b.adapter], NOW + 60_000, { force: true });
    expect(a.send).toHaveBeenCalledTimes(1);
    expect(b.send).toHaveBeenCalledTimes(2);
    expect((await history())?.delivered.b).toBe('ok');
    await drain([a.adapter, b.adapter], NOW + 600_000);
    expect(a.send).toHaveBeenCalledTimes(2);
    expect(await queued()).toBeUndefined();
  });

  it('does not turn absence of a previously intended destination into success', async () => {
    seed(event());
    const a = backend('a'),
      b = backend('b');
    b.send.mockRejectedValueOnce(new HttpError(429, 'limited'));
    await drain([a.adapter, b.adapter], NOW);
    await drain([a.adapter], NOW + 60_000);
    expect(await queued()).toMatchObject({ status: 'queued', delivered: { a: 'ok' } });
    expect(await history()).toMatchObject({ status: 'queued' });
  });

  it('refuses unresolved, cancelled and active rows on manual retry', async () => {
    store.set('history', [event('one', { status: 'needs-confirmation' })]);
    expect(await retryEvent('one')).toBe(false);
    store.set('history', [event('one', { status: 'failed', lastError: CANCELLED_ERROR })]);
    expect(await retryEvent('one')).toBe(false);
    seed(event('one', { delivered: { a: 'inflight' } }));
    expect(await retryEvent('one')).toBe(false);
  });

  it('deduplicates concurrent restoration from history', async () => {
    store.set('history', [event('one', { status: 'failed' })]);
    await Promise.all([retryEvent('one'), retryEvent('one')]);
    expect(await get('queue')).toHaveLength(1);
  });
});

describe('CS-094 undo and deletion', () => {
  it('honors a cancellation marker committed after the initial drain scan', async () => {
    seed(event('one'), event('two'));
    const a = backend('a');
    a.send.mockImplementationOnce(async () => {
      fault.queue = true;
      try {
        await expect(cancelEvent('two')).rejects.toThrow('fixture queue write failure');
        expect(await history('two')).toMatchObject({ lastError: CANCELLED_ERROR });
        expect(await queued('two')).toBeDefined();
      } finally {
        fault.queue = false;
      }
    });
    await drain([a.adapter], NOW);
    expect(a.send).toHaveBeenCalledTimes(1);
    expect(await queued('two')).toBeUndefined();
    expect(await history('two')).toMatchObject({ lastError: CANCELLED_ERROR });
  });

  it('refuses retry of a stale failed queue row with a cancelled history marker', async () => {
    seed(event('one', { status: 'failed', delivered: { a: 'failed' } }));
    fault.queue = true;
    try {
      await expect(cancelEvent('one')).rejects.toThrow('fixture queue write failure');
    } finally {
      fault.queue = false;
    }
    expect(await retryEvent('one')).toBe(false);
    expect(await retryEvent('one', { acknowledgeUncertain: true })).toBe(false);
    const a = backend('a');
    await drain([a.adapter], NOW);
    expect(a.send).not.toHaveBeenCalled();
    expect(await queued()).toBeUndefined();
  });

  it('stamps the undo deadline before enqueue becomes visible', async () => {
    store.set('settings', { undoWindowSeconds: 15 });
    const before = Date.now();
    await enqueue(event());
    expect((await queued())?.nextAttemptAt).toBeGreaterThanOrEqual(before + 15_000);
    const a = backend('a');
    await drain([a.adapter], before + 1);
    expect(a.send).not.toHaveBeenCalled();
  });

  it('cancels a different unclaimed event during a slow delivery', async () => {
    seed(event('one'), event('two'));
    const a = backend('a');
    a.send.mockImplementationOnce(async () => {
      expect(await cancelEvent('two')).toBe(true);
    });
    await drain([a.adapter], NOW);
    expect(a.send).toHaveBeenCalledTimes(1);
    expect(await history('two')).toMatchObject({ status: 'failed', lastError: CANCELLED_ERROR });
  });

  it('refuses undo on the active claim and on uncertainty', async () => {
    seed(event());
    const a = backend('a');
    a.send.mockImplementationOnce(async () => {
      expect(await cancelEvent('one')).toBe(false);
      throw new DOMException('timeout', 'AbortError');
    });
    await drain([a.adapter], NOW);
    expect(await cancelEvent('one')).toBe(false);
    expect(await history()).toMatchObject({ delivered: { a: 'uncertain' } });
  });

  it('deletion during A prevents B and does not resurrect history', async () => {
    seed(event());
    const a = backend('a'),
      b = backend('b');
    a.send.mockImplementationOnce(async () => {
      await deleteHistoryEntry('one');
    });
    await drain([a.adapter, b.adapter], NOW);
    expect(b.send).not.toHaveBeenCalled();
    expect(await queued()).toBeUndefined();
    expect(await history()).toBeUndefined();
  });

  it('delete and clear remove unsent jobs', async () => {
    seed(event('one'), event('two'));
    await deleteHistoryEntry('one');
    expect(await queued()).toBeUndefined();
    await clearHistory();
    const a = backend('a');
    await drain([a.adapter], NOW);
    expect(a.send).not.toHaveBeenCalled();
  });

  it('exports orphan claims as inactive uncertainty, never a live queue', async () => {
    seed(event('one', { delivered: { a: 'inflight', b: 'ok' } }));
    const backup = await exportStore();
    expect(backup.store.history).toEqual([
      expect.objectContaining({ delivered: { a: 'uncertain', b: 'ok' } }),
    ]);
    expect(JSON.stringify(backup)).not.toContain('inflight');
    store.clear();
    await importStore(backup);
    expect(await get('queue')).toBeUndefined();
    expect(queueSummary((await get('history')) ?? [])).toMatchObject({ uncertain: 1 });
  });
});

describe('CS-094 additional state boundaries', () => {
  it('requires explicit duplicate-risk acknowledgement before retrying uncertainty', async () => {
    seed(event('one', { status: 'failed', delivered: { a: 'ok', b: 'uncertain' } }));
    expect(await retryEvent('one')).toBe(false);
    expect(await retryEvent('one', { acknowledgeUncertain: true })).toBe(true);
    const a = backend('a'),
      b = backend('b');
    await drain([a.adapter, b.adapter], NOW);
    expect(a.send).not.toHaveBeenCalled();
    expect(b.send).toHaveBeenCalledTimes(1);
  });

  it('distinguishes explicit auth failure from generic 403 and permanent payload errors', async () => {
    seed(event());
    const a = backend('a'),
      b = backend('b');
    a.send.mockRejectedValueOnce(new HttpError(403, 'revoked', undefined, { authFailed: true }));
    b.send.mockRejectedValueOnce(new HttpError(422, 'invalid payload'));
    await drain([a.adapter, b.adapter], NOW);
    expect(a.disconnect).toHaveBeenCalledTimes(1);
    expect(b.disconnect).not.toHaveBeenCalled();
    expect(await history()).toMatchObject({
      status: 'failed',
      delivered: { a: 'failed', b: 'failed' },
    });
  });

  it('retains an intended failed destination through explicit retry while disconnected', async () => {
    seed(
      event('one', {
        status: 'failed',
        destinationIds: ['a', 'b'],
        delivered: { a: 'ok', b: 'failed' },
      }),
    );
    expect(await retryEvent('one')).toBe(true);
    const a = backend('a'),
      b = backend('b');
    await drain([a.adapter], NOW);
    expect(await queued()).toMatchObject({ status: 'queued', destinationIds: ['a', 'b'] });
    await drain([a.adapter, b.adapter], NOW);
    expect(a.send).not.toHaveBeenCalled();
    expect(b.send).toHaveBeenCalledTimes(1);
  });
});

describe('CS-094 projection and stale actions', () => {
  it('returns the persisted undo deadline and projects it to history', async () => {
    store.set('settings', { undoWindowSeconds: 15 });
    const entry = event();
    store.set('history', [entry]);
    const result = await enqueue(entry, undefined, true);
    expect(result?.undoUntil).toBeGreaterThan(Date.now());
    expect(await queued()).toEqual(result);
    expect((await history())?.undoUntil).toBe(result?.undoUntil);
  });

  it('does not recreate a deleted or already accepted history entry', async () => {
    const entry = event();
    expect(await enqueue(entry, undefined, true)).toBeUndefined();
    store.set('history', [{ ...entry, status: 'sent', delivered: { a: 'ok' } }]);
    expect(await enqueue(entry, undefined, true)).toBeUndefined();
    expect(await queued()).toBeUndefined();
  });

  it('never downgrades an accepted backup receipt to uncertainty', async () => {
    store.set('queue', [event('one', { delivered: { a: 'inflight' } })]);
    store.set('history', [event('one', { status: 'sent', delivered: { a: 'ok' } })]);
    expect((await exportStore()).store.history).toEqual([
      expect.objectContaining({ delivered: { a: 'ok' } }),
    ]);
  });

  it('does not transmit internal claim metadata to a backend', async () => {
    seed(event());
    const a = backend('a');
    await drain([a.adapter], NOW);
    const payload = a.send.mock.calls[0]?.[0];
    expect(payload).not.toHaveProperty('backendRetry');
    expect(payload).not.toHaveProperty('destinationIds');
    expect(payload?.delivered.a).toBeUndefined();
  });
});

describe('pre-merge safety regressions', () => {
  it.each([502, 503, 504])('holds ambiguous HTTP %s after dispatch', async (status) => {
    seed(event());
    const a = backend('a');
    a.send.mockRejectedValueOnce(new HttpError(status, 'gateway failure'));
    await drain([a.adapter], NOW);
    expect(await queued()).toMatchObject({ status: 'failed', delivered: { a: 'uncertain' } });
    await drain([a.adapter], NOW + 600_000, { force: true });
    expect(a.send).toHaveBeenCalledTimes(1);
  });

  it('retains mixed receipts during ordinary retry and correction', async () => {
    const entry = event('one', {
      status: 'failed',
      delivered: { a: 'ok', b: 'failed', c: 'uncertain' },
    });
    seed(entry);
    expect(await retryEvent(entry.id)).toBe(false);
    expect(await correctHistoryEntry(entry.id, { episode: 2 })).toBeNull();
    expect(await queued()).toEqual(entry);
    expect(await history()).toEqual(entry);
  });

  it('does not re-enqueue a sent event even when legacy receipts are missing', async () => {
    const entry = event();
    store.set('history', [{ ...entry, status: 'sent' }]);
    expect(await enqueue(entry, undefined, true)).toBeUndefined();
    expect(await queued()).toBeUndefined();
  });
});

it('recovers later orphan claims before the first network call', async () => {
  seed(event('one'), event('two', { delivered: { a: 'inflight' } }));
  const a = backend('a');
  a.send.mockImplementationOnce(async () => {
    expect((await queued('two'))?.delivered.a).toBe('uncertain');
  });
  await drain([a.adapter], NOW);
  expect(a.send).toHaveBeenCalledTimes(1);
});
