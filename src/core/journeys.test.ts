import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Backend, MediaState, ScrobbleEvent } from '../types';

const { store } = vi.hoisted(() => ({ store: new Map<string, unknown>() }));

// Storage is a serialization boundary, not a shared object reference.
vi.mock('wxt/browser', async () => ({
  browser: {
    storage: (await import('../test/fake-storage')).fakeStorage(store),
  },
}));

import { exportStore, importStore } from './backup';
import { handleHeartbeat } from './messages';
import { cancelEvent, drain, HttpError, queuedEvents, retryEvent } from './queue';
import { get } from './storage';

const START = Date.UTC(2026, 0, 1);
let clock = START;

function beat(progress: number, overrides: Partial<MediaState> = {}): MediaState {
  clock += 10_000;
  return {
    connectorId: 'generic-video',
    kind: 'movie',
    rawTitle: 'Example Film',
    url: 'https://example.com/watch',
    duration: 1200,
    progress,
    paused: false,
    capturedAt: clock,
    ...overrides,
  };
}

function destination(id: string) {
  const send = vi.fn(async (_event: ScrobbleEvent) => {});
  const backend: Backend = {
    id,
    supports: ['movie', 'novel'],
    needsResolution: false,
    isConnected: async () => true,
    connect: async () => {},
    disconnect: async () => {},
    search: async () => [],
    scrobble: send,
  };
  return { backend, send };
}

async function complete(candidates: Backend[] = []): Promise<ScrobbleEvent> {
  await handleHeartbeat(beat(0.2), { candidates });
  const [event] = await handleHeartbeat(beat(0.9), { candidates });
  if (!event) throw new Error('Expected a completed event');
  return event;
}

beforeEach(() => {
  store.clear();
  store.set('settings', { undoWindowSeconds: 0 });
  clock = START;
});

describe('cross-module consumption journeys', () => {
  it('preserves identity through replay, backup, restore and migration', async () => {
    const event = await complete();
    const a = destination('first');
    const b = destination('second');

    expect(await queuedEvents()).toEqual([]);
    expect(await retryEvent(event.id)).toBe(true);
    await drain([a.backend], START + 100_000);
    expect(a.send).toHaveBeenCalledTimes(1);

    const backup = JSON.parse(JSON.stringify(await exportStore()));
    store.clear();
    await importStore(backup);
    await importStore(backup);
    expect(await get('history')).toHaveLength(1);

    expect(await retryEvent(event.id)).toBe(true);
    await drain([a.backend, b.backend], START + 200_000);
    expect(a.send).toHaveBeenCalledTimes(1);
    expect(b.send).toHaveBeenCalledTimes(1);
    expect(await queuedEvents()).toEqual([]);
    expect(await get('history')).toEqual([
      expect.objectContaining({
        id: event.id,
        createdAt: event.createdAt,
        state: event.state,
        status: 'sent',
        delivered: { first: 'ok', second: 'ok' },
      }),
    ]);
  });

  it('restores partial delivery without replay until an explicit retry', async () => {
    const a = destination('first');
    const b = destination('second');
    b.send.mockRejectedValueOnce(new HttpError(429, 'Rate limited', 60));
    const event = await complete([a.backend, b.backend]);
    await drain([a.backend, b.backend], START + 100_000);

    const backup = JSON.parse(JSON.stringify(await exportStore()));
    store.clear();
    await importStore(backup);
    expect(await queuedEvents()).toEqual([]);
    await drain([a.backend, b.backend], START + 150_000);
    expect(b.send).toHaveBeenCalledTimes(1);
    expect(await retryEvent(event.id)).toBe(true);
    await drain([a.backend, b.backend], START + 200_000);

    expect(a.send).toHaveBeenCalledTimes(1);
    expect(b.send).toHaveBeenCalledTimes(2);
    expect(await queuedEvents()).toEqual([]);
    expect(await get('history')).toEqual([
      expect.objectContaining({
        id: event.id,
        status: 'sent',
        delivered: { first: 'ok', second: 'ok' },
      }),
    ]);
  });

  it('preserves a cancelled event without delivering it after restoring a backup', async () => {
    const a = destination('first');
    const event = await complete([a.backend]);
    expect(await cancelEvent(event.id)).toBe(true);

    const backup = JSON.parse(JSON.stringify(await exportStore()));
    store.clear();
    await importStore(backup);
    await drain([a.backend], START + 100_000);

    expect(a.send).not.toHaveBeenCalled();
    expect(await queuedEvents()).toEqual([]);
    expect(await get('history')).toEqual([
      expect.objectContaining({ id: event.id, status: 'failed', lastError: 'Cancelled by user' }),
    ]);
  });
});

it('preserves an ambiguous 503 across backup and restore without blind replay', async () => {
  const a = destination('first');
  const b = destination('second');
  b.send.mockRejectedValueOnce(new HttpError(503, 'Unavailable'));
  const event = await complete([a.backend, b.backend]);
  await drain([a.backend, b.backend], START + 100_000);
  const backup = JSON.parse(JSON.stringify(await exportStore()));
  store.clear();
  await importStore(backup);
  expect(await get('history')).toEqual([
    expect.objectContaining({ id: event.id, delivered: { first: 'ok', second: 'uncertain' } }),
  ]);
  expect(await retryEvent(event.id)).toBe(false);
  await drain([a.backend, b.backend], START + 900_000, { force: true });
  expect(a.send).toHaveBeenCalledTimes(1);
  expect(b.send).toHaveBeenCalledTimes(1);
});
