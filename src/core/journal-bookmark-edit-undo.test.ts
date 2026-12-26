import { describe, expect, it } from 'vitest';
import {
  addWork,
  journal,
  saveEdition,
  saveReadingBookmark,
  saveReadingBookmarkReversible,
  undoReadingBookmarkChanges,
  BookmarkReviewChanged,
  removeReadingBookmark,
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
    expect(result.change.previous).toEqual({ bookmark: target, index: 1 });
    expect(result.data.readingBookmarks![1]).toMatchObject({ position: 5, updatedAt: 300 });
    expect(undoReadingBookmarkChanges(result.data, [result.change])).toEqual(data);
  });
  it('has no previous row for a new bookmark and rejects undo of a missing one', () => {
    const data = seeded();
    const target = data.readingBookmarks![0]!;
    const added = saveReadingBookmarkReversible(
      data,
      { workId: target.workId, editionId: target.editionId, unit: 'percent', position: 25 },
      400,
    );
    expect(added.change.previous).toBeUndefined();
    const edited = saveReadingBookmarkReversible(data, { ...target, position: 17 }, 402);
    expect(() =>
      undoReadingBookmarkChanges({ ...data, readingBookmarks: [] }, [edited.change]),
    ).toThrow(BookmarkReviewChanged);
  });
  it('rejects stale edits, deletes and undo without affecting a different bookmark', () => {
    const data = seeded();
    const target = data.readingBookmarks![0]!;
    const fields = { workId: target.workId, editionId: target.editionId, unit: target.unit };
    const first = saveReadingBookmarkReversible(data, { ...fields, position: 14, total: 60 }, 300, {
      expected: target,
    });
    const newer = saveReadingBookmark(first.data, { ...fields, position: 21, total: 60 }, 300);
    // Same ID and timestamp is not proof: the newer position must win.
    expect(() =>
      saveReadingBookmarkReversible(newer, { ...fields, position: 40 }, 301, {
        expected: { ...first.change.written },
      }),
    ).toThrow(BookmarkReviewChanged);
    expect(() => removeReadingBookmark(newer, target.id, first.change.written)).toThrow(
      BookmarkReviewChanged,
    );
    expect(() => undoReadingBookmarkChanges(newer, [first.change])).toThrow(BookmarkReviewChanged);
    expect(newer.readingBookmarks).toEqual([
      data.readingBookmarks![1],
      { ...first.change.written, position: 21 },
    ]);
    expect(
      removeReadingBookmark(newer, target.id, newer.readingBookmarks![1]).removed?.bookmark
        .position,
    ).toBe(21);
  });

  it('does not create a new row over a bookmark created after opening the form', () => {
    const data = seeded();
    const target = data.readingBookmarks![0]!;
    const fields = { workId: target.workId, editionId: target.editionId, unit: 'percent' as const };
    const newer = saveReadingBookmark(data, { ...fields, position: 80 }, 300);
    expect(() =>
      saveReadingBookmarkReversible(newer, { ...fields, position: 50 }, 400, {
        expected: undefined,
      }),
    ).toThrow(BookmarkReviewChanged);
  });
});
