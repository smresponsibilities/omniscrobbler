import { describe, expect, it } from 'vitest';
import { selectAniListBatch } from './anilist-runtime';

describe('CS-108 AniList scan rotation', () => {
  it('bounds each scan, deduplicates IDs and wraps after the last page', () => {
    const ids = [9, 3, 8, 4, 2, 1, 5, 5, 6, 7];
    expect(selectAniListBatch(ids)).toEqual([1, 2, 3, 4, 5]);
    expect(selectAniListBatch(ids, '5')).toEqual([6, 7, 8, 9]);
    expect(selectAniListBatch(ids, '9')).toEqual([1, 2, 3, 4, 5]);
    expect(() => selectAniListBatch(ids, 'invalid')).toThrow();
  });
});
