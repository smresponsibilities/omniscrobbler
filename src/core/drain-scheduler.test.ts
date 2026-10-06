import { describe, expect, it, vi } from 'vitest';
import type { Backend } from '../types';

import { drainWhenOnlineOrAlarm } from './drain-scheduler';

const sentTo = vi.fn();

function backend(id: string): Backend {
  return {
    id,
    supports: ['movie', 'show', 'anime', 'manga', 'novel'],
    isConnected: () => Promise.resolve(true),
    connect: () => Promise.resolve(),
    disconnect: () => Promise.resolve(),
    search: () => Promise.resolve([]),
    scrobble: () => {
      sentTo(id);
      return Promise.resolve();
    },
  };
}

describe('drainWhenOnlineOrAlarm', () => {
  it('hands only connected backends to the queue drain', async () => {
    const candidates = [backend('trakt'), backend('anilist')];
    const drainedWith: Array<readonly Backend[]> = [];
    await drainWhenOnlineOrAlarm({
      listConnected: () => Promise.resolve(candidates),
      drainQueue: (list) => {
        drainedWith.push(list);
        return Promise.resolve();
      },
    });
    expect(drainedWith).toEqual([candidates]);
  });

  it('survives a failing probe without throwing out of the scheduler', async () => {
    await expect(
      drainWhenOnlineOrAlarm({
        listConnected: () => Promise.reject(new Error('boom')),
        drainQueue: () => Promise.resolve(),
      }),
    ).resolves.toBeUndefined();
  });
});
