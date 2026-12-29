import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { local } = vi.hoisted(() => ({ local: new Map<string, unknown>() }));
vi.mock('wxt/browser', async () => ({
  browser: { storage: (await import('../test/fake-storage')).fakeStorage(local) },
}));
import { viewedActivityStore } from './viewing-import-review';

interface Row {
  title: string;
}
const valid = (value: unknown): value is Row =>
  typeof value === 'object' && !!value && 'title' in value && typeof value.title === 'string';
const merge = (current: readonly Row[], incoming: readonly Row[]) => {
  const titles = new Map(current.map((row) => [row.title, row]));
  for (const row of incoming) titles.set(row.title, row);
  return { rows: [...titles.values()], added: titles.size - current.length };
};
const keys = ['imports:netflix', 'imports:prime-video', 'imports:youtube'] as const;

beforeEach(() => {
  local.clear();
  vi.stubGlobal('navigator', {
    locks: { request: (_name: string, run: () => Promise<void>) => run() },
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('viewing activity review boundary', () => {
  it.each(keys)('does not revive cleared rows after a stale file preview (%s)', async (key) => {
    const a = viewedActivityStore(key, valid, merge);
    const b = viewedActivityStore(key, valid, merge);
    const saved = { title: 'cleared' };
    await a.apply([saved], await a.review());
    const stale = await a.review();
    await b.clear(await b.review());
    await expect(a.apply([saved, { title: 'pending' }], stale)).rejects.toThrow('No rows changed.');
    expect((await a.review()).rows).toEqual([]);
    expect(await a.apply([{ title: 'explicit new review' }], await a.review())).toBe(1);
  });

  it.each(keys)(
    'preserves a same-count replacement made after the clear review (%s)',
    async (key) => {
      const a = viewedActivityStore(key, valid, merge);
      const b = viewedActivityStore(key, valid, merge);
      await a.apply([{ title: 'reviewed' }], await a.review());
      const stale = await a.review();
      await b.clear(await b.review());
      const replacement = { title: 'unreviewed replacement' };
      await b.apply([replacement], await b.review());
      await expect(a.clear(stale)).rejects.toThrow('No rows changed.');
      expect((await a.review()).rows).toEqual([replacement]);
      await a.clear(await a.review());
      expect((await a.review()).rows).toEqual([]);
    },
  );

  it('does not accept reviews from other datasets or silently mutate when native locks are missing', async () => {
    const a = viewedActivityStore(keys[0], valid, merge);
    const b = viewedActivityStore(keys[1], valid, merge);
    const untouched = [{ title: 'separate data' }];
    local.set(keys[1], untouched);
    await expect(b.clear(await a.review())).rejects.toThrow('Review this source');
    const review = await a.review();
    vi.stubGlobal('navigator', {});
    await expect(a.apply([{ title: 'must not write' }], review)).rejects.toThrow(
      'locking unavailable',
    );
    expect((await a.review()).rows).toEqual([]);
    expect((await b.review()).rows).toEqual(untouched);
  });

  it('preserves malformed stored data instead of guessing at the reviewed scope', async () => {
    const malformed = [{ title: true }];
    local.set(keys[2], malformed);
    const a = viewedActivityStore(keys[2], valid, merge);
    await expect(a.review()).rejects.toThrow('Existing data was preserved.');
    expect(local.get(keys[2])).toEqual(malformed);
  });
});
