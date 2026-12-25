import { describe, expect, it } from 'vitest';
import { historyOriginEstimate } from './local-history-retention';

describe('extension-origin storage estimate', () => {
  const storage = (estimate: StorageManager['estimate']) => ({ estimate }) as StorageManager;

  it('distinguishes real zero usage from unavailable or impossible estimates', async () => {
    expect(await historyOriginEstimate(storage(async () => ({ usage: 0, quota: 2_000 })))).toEqual({
      usage: 0,
      quota: 2_000,
    });
    expect(await historyOriginEstimate(undefined)).toBeUndefined();
    expect(await historyOriginEstimate(storage(async () => ({ quota: 2_000 })))).toBeUndefined();
    expect(
      await historyOriginEstimate(storage(async () => ({ usage: 2_000, quota: 0 }))),
    ).toBeUndefined();
    expect(
      await historyOriginEstimate(storage(async () => ({ usage: Infinity, quota: 2_000 }))),
    ).toBeUndefined();
    expect(
      await historyOriginEstimate(
        storage(async () => {
          throw new Error('unavailable');
        }),
      ),
    ).toBeUndefined();
  });
});
