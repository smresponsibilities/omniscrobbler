import { describe, expect, it } from 'vitest';
import {
  addWork,
  journal,
  saveEdition,
  saveReadingBookmark,
  removeReadingBookmark,
  restoreReadingBookmark,
} from './journal';

describe('reversible reading bookmark removal', () => {
  const fields = {
    title: 'Book',
    category: 'book' as const,
    creator: 'Author',
    edition: 'First',
    status: 'planned' as const,
    note: '',
  };
  function seeded() {
    let data = addWork(journal(undefined), fields);
    const workId = data.works[0]!.id;
    data = saveEdition(data, { workId, label: 'Print', format: 'print' });
    const editionId = data.editions![0]!.id;
    data = saveReadingBookmark(data, { workId, editionId, unit: 'page', position: 10 });
    data = saveReadingBookmark(data, { workId, editionId, unit: 'chapter', position: 2 });
    data = saveReadingBookmark(data, { workId, editionId, unit: 'percent', position: 50 });
    return data;
  }
  it('removes a bookmark and restores it at the same position', () => {
    const data = seeded();
    const target = data.readingBookmarks![1]!;
    const result = removeReadingBookmark(data, target.id);
    expect(result.removed).toEqual({ bookmark: target, index: 1 });
    expect(result.data.readingBookmarks).toHaveLength(2);
    expect(restoreReadingBookmark(result.data, result.removed!)).toEqual(data);
  });
  it('returns no removed bookmark for an unknown id', () => {
    const data = seeded();
    const result = removeReadingBookmark(data, 'missing');
    expect(result.removed).toBeUndefined();
    expect(result.data).toEqual(data);
  });
  it('rejects restoring a duplicate or conflicting bookmark', () => {
    const data = seeded();
    const target = data.readingBookmarks![0]!;
    const result = removeReadingBookmark(data, target.id);
    const restored = restoreReadingBookmark(result.data, result.removed!);
    expect(() => restoreReadingBookmark(restored, result.removed!)).toThrow();
    const sameUnit = saveReadingBookmark(result.data, {
      workId: target.workId,
      editionId: target.editionId,
      unit: target.unit,
      position: 99,
    });
    expect(() => restoreReadingBookmark(sameUnit, result.removed!)).toThrow();
  });
});
