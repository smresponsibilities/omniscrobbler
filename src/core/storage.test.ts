import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScrobbleEvent } from '../types';

const { store, localChangeListeners, beforeSet } = vi.hoisted(() => ({
  beforeSet: vi.fn(),
  store: new Map<string, unknown>(),
  localChangeListeners: new Set<(changes: Record<string, unknown>, area: string) => void>(),
}));

vi.mock('wxt/browser', async () => ({
  browser: {
    storage: (await import('../test/fake-storage')).fakeStorage(store, {
      listeners: localChangeListeners,
      beforeSet,
    }),
  },
}));

import { activeChainsCount, get, getMany, set, update, onLocalChange } from './storage';

/** Deliver one storage change to every live listener, the way the browser would. */
function emitChange(area: string): void {
  for (const listener of localChangeListeners) listener({}, area);
}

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
  vi.stubGlobal('navigator', {});
  store.clear();
  beforeSet.mockReset();
  localChangeListeners.clear();
});

afterEach(() => vi.unstubAllGlobals());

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

  it('prunes promise chains after completion to prevent memory leaks', async () => {
    await update('queue', (current) => [...(current ?? []), event('a')]);
    expect(activeChainsCount()).toBe(0);
  });

  it('keeps chain while queued updates are in-flight and cleans up when finished', async () => {
    const first = update('queue', (current) => [...(current ?? []), event('first')]);
    const second = update('queue', (current) => [...(current ?? []), event('second')]);

    expect(activeChainsCount()).toBe(1);
    await Promise.all([first, second]);
    expect(activeChainsCount()).toBe(0);
    expect(await get('queue')).toEqual([event('first'), event('second')]);
  });

  it('cleans up chains even if an update throws', async () => {
    await expect(
      update('queue', () => {
        throw new Error('update boom');
      }),
    ).rejects.toThrow('update boom');
    expect(activeChainsCount()).toBe(0);
  });

  it('preserves committed settings and releases queued writes after a quota rejection', async () => {
    await set('settings', { notificationMode: 'all', themeMode: 'dark' });
    const original = await get('settings');
    beforeSet.mockImplementationOnce(() => {
      throw new Error('QUOTA_BYTES exceeded');
    });
    const failed = update('settings', (current) => ({ ...current, themeMode: 'light' }));
    const rejected = expect(failed).rejects.toThrow('QUOTA_BYTES exceeded');
    const recovered = update('settings', (current) => {
      expect(current).toEqual(original);
      return { ...current, notificationMode: 'completion-only' as const };
    });
    await rejected;
    await recovered;
    expect(await get('settings')).toEqual({
      notificationMode: 'completion-only',
      themeMode: 'dark',
    });
    expect(activeChainsCount()).toBe(0);
  });

  it('does not re-write storage when update returns unchanged current', async () => {
    const original = [event('a')];
    await set('queue', original);
    const setSpy = vi.spyOn(store, 'set');
    setSpy.mockClear();

    await update('queue', (current) => current ?? []);
    expect(setSpy).not.toHaveBeenCalled();
    expect(await get('queue')).toEqual(original);
  });
});

describe('onLocalChange', () => {
  it('runs the handler for a local change and not for another storage area', () => {
    const seen: string[] = [];
    const stop = onLocalChange(() => seen.push('changed'));

    emitChange('sync');
    expect(seen).toEqual([]);

    emitChange('local');
    expect(seen).toEqual(['changed']);
    stop();
  });

  it('runs every live subscriber once per change', () => {
    const first: string[] = [];
    const second: string[] = [];
    const stopFirst = onLocalChange(() => first.push('a'));
    const stopSecond = onLocalChange(() => second.push('b'));

    emitChange('local');
    expect(first).toEqual(['a']);
    expect(second).toEqual(['b']);

    stopFirst();
    stopSecond();
  });

  it('calls nothing after unsubscribe, and leaves other subscribers alone', () => {
    const first: string[] = [];
    const second: string[] = [];
    const stopFirst = onLocalChange(() => first.push('a'));
    const stopSecond = onLocalChange(() => second.push('b'));

    stopFirst();
    emitChange('local');
    expect(first).toEqual([]);
    expect(second).toEqual(['b']);

    // The leak this exists to prevent: an unmounted view must not keep a listener behind.
    stopSecond();
    expect(localChangeListeners.size).toBe(0);
  });
});

describe('getMany', () => {
  it('reads multiple keys in one call and maps undefined for missing keys', async () => {
    await set('settings', { thresholds: { videoThreshold: 0.75 } });
    const result = await getMany(['settings', 'session'] as const);
    expect(result.settings?.thresholds?.videoThreshold).toBe(0.75);
    expect(result.session).toBeUndefined();
  });
});

describe('Web Locks', () => {
  it('serializes updates and releases the lock after rejection', async () => {
    let chain = Promise.resolve();
    const request = vi.fn((name: string, callback: () => Promise<void>) => {
      expect(name).toBe('omni:storage:settings');
      const next = chain.then(callback);
      chain = next.catch(() => {});
      return next;
    });
    vi.stubGlobal('navigator', { locks: { request } });
    try {
      await Promise.all([
        update('settings', (current) => ({ ...current, a: 1 })),
        update('settings', (current) => ({ ...current, b: 2 })),
      ]);
      await expect(
        update('settings', () => {
          throw new Error('boom');
        }),
      ).rejects.toThrow('boom');
      await update('settings', (current) => ({ ...current, c: 3 }));
      expect(await get('settings')).toEqual({ a: 1, b: 2, c: 3 });
      expect(request).toHaveBeenCalledTimes(4);
      expect(activeChainsCount()).toBe(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
