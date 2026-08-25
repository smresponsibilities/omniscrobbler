import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScrobbleEvent } from '../types';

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

import { get, set, update } from './storage';

function event(id: string): ScrobbleEvent {
  return {
    id,
    status: 'pending',
    attempts: 0,
    createdAt: 0,
    delivered: {},
    state: {
      connectorId: 'generic-video',
      kind: 'movie',
      url: 'https://example.com/watch',
      rawTitle: id,
      progress: 1,
      paused: false,
      capturedAt: 0,
    },
  };
}

beforeEach(() => {
  store.clear();
});

describe('storage wrapper', () => {
  it('round-trips a value through set and get', async () => {
    await set('queue', [event('e1')]);
    expect(await get('queue')).toEqual([event('e1')]);
  });

  it('returns undefined for a key that was never written', async () => {
    expect(await get('settings')).toBeUndefined();
  });

  it('gives update the current stored value', async () => {
    await set('history', [event('a')]);
    let seen: readonly ScrobbleEvent[] | undefined;
    await update('history', (current) => {
      seen = current;
      return [...(current ?? []), event('b')];
    });
    expect(seen).toEqual([event('a')]);
    expect(await get('history')).toEqual([event('a'), event('b')]);
  });

  it('lands both of two interleaved updates on the same key', async () => {
    const first = update('queue', (current) => [...(current ?? []), event('a')]);
    const second = update('queue', (current) => [...(current ?? []), event('b')]);
    await Promise.all([first, second]);
    expect(await get('queue')).toEqual([event('a'), event('b')]);
  });

  it('clears the key when update applies null', async () => {
    await set('history', [event('a')]);
    await update('history', () => null);
    expect(await get('history')).toBeUndefined();
  });
});
