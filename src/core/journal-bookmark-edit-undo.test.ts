import { describe, expect, it } from 'vitest';
import {
  addWork,
  journal,
  saveEdition,
  saveReadingBookmark,
  saveReadingBookmarkReversible,
  undoReadingBookmarkSave,
} from './journal';

describe('reversible reading bookmark edit', () => {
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
    data = saveReadingBookmark(data, { workId, editionId, unit: 'page', position: 10 }, 100);
    data = saveReadingBookmark(data, { workId, editionId, unit: 'chapter', position: 2 }, 200);
    return data;
  }
  it('restores the exact prior bookmark after an edit', () => {
    const data = seeded();
    const target = data.readingBookmarks![1]!;
    const result = saveReadingBookmarkReversible(
      data,
      { workId: target.workId, editionId: target.editionId, unit: 'chapter', position: 5 },
      300,
    );
    expect(result.previous).toEqual({ bookmark: target, index: 1 });
    expect(result.data.readingBookmarks![1]).toMatchObject({ position: 5, updatedAt: 300 });
    expect(undoReadingBookmarkSave(result.data, result.previous!)).toEqual(data);
  });
  it('has no previous row for a new bookmark and rejects undo of a missing one', () => {
    const data = seeded();
    const target = data.readingBookmarks![0]!;
    const added = saveReadingBookmarkReversible(
      data,
      { workId: target.workId, editionId: target.editionId, unit: 'percent', position: 25 },
      400,
    );
    expect(added.previous).toBeUndefined();
    expect(() =>
      undoReadingBookmarkSave({ ...data, readingBookmarks: [] }, { bookmark: target, index: 0 }),
    ).toThrow();
  });
});
