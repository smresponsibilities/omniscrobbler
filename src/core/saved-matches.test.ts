import { beforeEach, describe, expect, it, vi } from 'vitest';

const { store } = vi.hoisted(() => ({ store: new Map<string, unknown>() }));
vi.mock('wxt/browser', async () => ({
  browser: { storage: (await import('../test/fake-storage')).fakeStorage(store) },
}));

import { clearSavedMatches, listSavedMatches, removeSavedMatch } from './saved-matches';

beforeEach(() => store.clear());

describe('saved matching decisions', () => {
  it('does not expose credentials or unrelated history', async () => {
    store.set('alias:movie:test', { title: 'Correct title' });
    store.set('not-media:movie:trailer', true);
    store.set('credentials:llm', { apiKey: 'secret' });
    store.set('history', [{ id: 'local history' }]);
    const rows = await listSavedMatches();
    expect(rows.map((row) => row.label)).toEqual(['Correct title', 'Not media']);
    expect(JSON.stringify(rows)).not.toContain('secret');
  });

  it('forgets only the selected decision and its exact cache', async () => {
    store.set('alias:movie:a', { title: 'A' });
    store.set('alias:movie:b', { title: 'B' });
    store.set('resolveCache', { 'movie:a': {}, 'movie:b': {} });
    store.set('credentials:llm', { apiKey: 'secret' });
    const reviewed = await listSavedMatches();
    expect(await removeSavedMatch('credentials:llm', reviewed)).toBe(false);
    expect(await removeSavedMatch('alias:movie:a', reviewed)).toBe(true);
    expect(store.has('alias:movie:a')).toBe(false);
    expect(store.has('alias:movie:b')).toBe(true);
    expect(store.get('resolveCache')).toEqual({ 'movie:b': {} });
    expect(store.has('credentials:llm')).toBe(true);
    expect(await removeSavedMatch('alias:movie:a', reviewed)).toBe(false);
  });

  it('requires fresh review after a replacement or addition without mutating matching data', async () => {
    store.set('alias:movie:a', { title: 'Original', ids: { tmdb: 1 } });
    store.set('resolveCache', { 'movie:a': { retained: true } });
    const reviewed = await listSavedMatches();
    store.set('alias:movie:a', { title: 'Original', ids: { tmdb: 2 } });
    expect(await removeSavedMatch('alias:movie:a', reviewed)).toBe(false);
    expect(store.get('alias:movie:a')).toEqual({ title: 'Original', ids: { tmdb: 2 } });
    expect(store.get('resolveCache')).toEqual({ 'movie:a': { retained: true } });
    const refreshed = await listSavedMatches();
    store.set('not-media:added-in-other-context', true);
    expect(await clearSavedMatches(refreshed)).toBe(false);
    expect(store.has('alias:movie:a')).toBe(true);
    expect(store.get('not-media:added-in-other-context')).toBe(true);
    expect(await clearSavedMatches(await listSavedMatches())).toBe(true);
    expect([...store.keys()]).toEqual([]);
  });

  it('clears only matching data and keeps unrelated storage', async () => {
    for (const key of ['alias:movie:test', 'not-media:trailer', 'resolveCache', 'resolve:old']) {
      store.set(key, {});
    }
    store.set('history', ['preserved']);
    store.set('backends:trakt', { token: 'preserved' });
    expect(await clearSavedMatches(await listSavedMatches())).toBe(true);
    expect([...store.keys()]).toEqual(['history', 'backends:trakt']);
  });
});
