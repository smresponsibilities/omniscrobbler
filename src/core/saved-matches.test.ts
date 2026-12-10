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
    expect(await removeSavedMatch('credentials:llm')).toBe(false);
    expect(await removeSavedMatch('alias:movie:a')).toBe(true);
    expect(store.has('alias:movie:a')).toBe(false);
    expect(store.has('alias:movie:b')).toBe(true);
    expect(store.get('resolveCache')).toEqual({ 'movie:b': {} });
    expect(store.has('credentials:llm')).toBe(true);
    expect(await removeSavedMatch('alias:movie:a')).toBe(false);
  });

  it('clears only matching data and keeps unrelated storage', async () => {
    for (const key of ['alias:movie:test', 'not-media:trailer', 'resolveCache', 'resolve:old']) {
      store.set(key, {});
    }
    store.set('history', ['preserved']);
    store.set('backends:trakt', { token: 'preserved' });
    await clearSavedMatches();
    expect([...store.keys()]).toEqual(['history', 'backends:trakt']);
  });
});
