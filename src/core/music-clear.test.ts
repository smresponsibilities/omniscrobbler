import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { browser } from 'wxt/browser';
import {
  clearObservedListens,
  listObservedListens,
  MUSIC_KEY,
  ObservedMusicReviewChangedError,
} from './music-capture';
import type { ObservedListen } from './music-observation';

vi.mock('wxt/browser', async () => {
  const { fakeStorage } = await import('../test/fake-storage');
  return { browser: { storage: fakeStorage() } };
});

beforeEach(async () => {
  await browser.storage.local.clear();
  vi.stubGlobal('navigator', { locks: { request: (_key: string, run: () => unknown) => run() } });
});
afterEach(() => vi.unstubAllGlobals());

function listen(id: string): ObservedListen {
  return {
    id,
    videoId: 'ABCDEFGHIJK',
    artist: 'Synthetic artist',
    title: 'Fixture ' + id,
    listenedAt: 1000,
    duration: 180,
    observedSeconds: 90,
  };
}
const observed = (listens: ObservedListen[]) => ({ version: 1, sessions: {}, listens });

describe('reviewed local music cleanup', () => {
  it('keeps a concurrent listen and separate imported history, then honors a fresh review', async () => {
    const first = listen('first');
    const second = listen('second');
    const imported = [{ marker: 'unrelated source' }];
    await browser.storage.local.set({
      [MUSIC_KEY]: observed([first]),
      'imports:listenbrainz:v1': imported,
    });
    const prior = await listObservedListens();
    await browser.storage.local.set({ [MUSIC_KEY]: observed([second, first]) });
    await expect(clearObservedListens(prior)).rejects.toBeInstanceOf(
      ObservedMusicReviewChangedError,
    );
    expect(await listObservedListens()).toEqual([second, first]);
    await clearObservedListens(await listObservedListens());
    expect(await browser.storage.local.get()).toEqual({ 'imports:listenbrainz:v1': imported });
  });

  it('rejects a changed row with the same count and fails closed without cross-tab locks', async () => {
    const first = listen('first');
    await browser.storage.local.set({ [MUSIC_KEY]: observed([first]) });
    const prior = await listObservedListens();
    const changed = { ...first, observedSeconds: 91 };
    await browser.storage.local.set({ [MUSIC_KEY]: observed([changed]) });
    await expect(clearObservedListens(prior)).rejects.toBeInstanceOf(
      ObservedMusicReviewChangedError,
    );
    vi.stubGlobal('navigator', {});
    await expect(clearObservedListens([changed])).rejects.toThrow('Cross-tab locking');
    expect(await listObservedListens()).toEqual([changed]);
  });
});
