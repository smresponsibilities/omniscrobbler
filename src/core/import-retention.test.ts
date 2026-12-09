import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { store } = vi.hoisted(() => ({ store: new Map<string, unknown>() }));
vi.mock('wxt/browser', async () => ({
  browser: { storage: (await import('../test/fake-storage')).fakeStorage(store) },
}));
import { commitRetention, importUsage, planRetention, previewRetention } from './import-retention';

beforeEach(() => {
  store.clear();
  vi.stubGlobal('navigator', {
    locks: { request: (_name: string, run: () => Promise<void>) => run() },
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('explicit imported history retention', () => {
  it('keeps cutoff day and malformed dates rather than guessing', () => {
    const old = { date: '2026-01-01' };
    const kept = [{ date: '2026-02-01' }, { date: '2026-02-30' }, { date: 'unknown' }];
    expect(planRetention('imports:netflix', [old, ...kept], '2026-02-01')).toEqual({
      kept,
      removed: 1,
      unknownDates: 2,
    });
    expect(() => planRetention('imports:netflix', [], '2026-02-30')).toThrow();
  });

  it('uses seconds for music/game records and UTC timestamps for YouTube', () => {
    const before = { listenedAt: 1700000000 };
    const after = { listenedAt: 1800000000 };
    expect(planRetention('imports:listenbrainz:v1', [before, after], '2026-01-01').kept).toEqual([
      after,
    ]);
    expect(
      planRetention('imports:youtube', [{ time: '2026-01-01T00:00:00.000000001Z' }], '2026-01-01')
        .removed,
    ).toBe(0);
    expect(
      planRetention('imports:playnite-sessions:v1', [{ stoppedAt: 1700000000 }], '2026-01-01')
        .removed,
    ).toBe(1);
  });

  it('refuses destructive changes without cross-context storage locking', async () => {
    const key = 'imports:netflix';
    const original = [{ date: '2025-01-01' }];
    store.set(key, original);
    const preview = await previewRetention(key, '2026-01-01');
    vi.stubGlobal('navigator', {});
    await expect(commitRetention(preview)).rejects.toThrow('locking unavailable');
    expect(store.get(key)).toEqual(original);
  });

  it('refuses a stale preview and never touches receipts, history or unrelated imports', async () => {
    const key = 'imports:netflix';
    const old = { title: 'Old', date: '2025-01-01', ordinal: 1 };
    const recent = { title: 'Recent', date: '2026-01-01', ordinal: 1 };
    store.set(key, [old]);
    store.set('music-receipts:listenbrainz:v1', [{ id: 'receipt' }]);
    store.set('history', ['preserve']);
    const preview = await previewRetention(key, '2026-01-01');
    store.set(key, [old, recent]);
    await expect(commitRetention(preview)).rejects.toThrow('changed');
    expect(store.get(key)).toEqual([old, recent]);
    expect(await commitRetention(await previewRetention(key, '2026-01-01'))).toBe(1);
    expect(store.get(key)).toEqual([recent]);
    expect(store.get('history')).toEqual(['preserve']);
    expect(store.get('music-receipts:listenbrainz:v1')).toEqual([{ id: 'receipt' }]);
    expect((await importUsage()).find((row) => row.key === key)?.count).toBe(1);
  });
});
