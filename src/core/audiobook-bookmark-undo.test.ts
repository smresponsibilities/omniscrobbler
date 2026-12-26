import { describe, expect, it } from 'vitest';
import {
  addWork,
  BookmarkReviewChanged,
  journal,
  readingBookmark,
  saveEdition,
  saveReadingBookmark,
} from './journal';
import {
  saveAudiobookBookmark,
  saveAudiobookBookmarkReversible,
  undoAudiobookBookmark,
} from './audiobook-progress';

function seeded() {
  let data = addWork(journal(undefined), {
    title: 'Dune',
    category: 'book',
    creator: 'Frank Herbert',
    edition: '',
    status: 'planned',
    note: '',
  });
  const workId = data.works[0]!.id;
  data = saveEdition(data, { workId, label: 'Print', format: 'print' });
  data = saveEdition(data, { workId, label: 'Audio', format: 'audiobook' });
  return { data, workId, printId: data.editions![0]!.id, audioId: data.editions![1]!.id };
}

describe('undo saving an audiobook bookmark', () => {
  it('restores the exact prior chapter and seconds bookmarks after an edit', () => {
    const { data, workId, audioId } = seeded();
    const before = saveAudiobookBookmark(data, {
      workId,
      editionId: audioId,
      chapter: 2,
      seconds: 120,
    });
    const earlier = before.readingBookmarks![0]!;
    const result = saveAudiobookBookmarkReversible(
      before,
      { workId, editionId: audioId, chapter: 4, seconds: 300 },
      9999,
    );
    expect(result.change.entries.map((entry) => entry.written.unit)).toEqual([
      'chapter',
      'seconds',
    ]);
    expect(result.change.entries[0]!.previous).toMatchObject({
      bookmark: { id: earlier.id, position: 2 },
      index: 0,
    });
    expect(result.data.readingBookmarks?.find((row) => row.unit === 'chapter')).toMatchObject({
      id: earlier.id,
      position: 4,
      updatedAt: 9999,
    });
    expect(undoAudiobookBookmark(result.data, result.change)).toEqual(before);
  });

  it('removes new chapter and seconds bookmarks on undo and keeps other rows', () => {
    const { data, workId, printId, audioId } = seeded();
    const seededPrint = saveReadingBookmark(
      data,
      { workId, editionId: printId, unit: 'page', position: 12 },
      10,
    );
    const result = saveAudiobookBookmarkReversible(
      seededPrint,
      { workId, editionId: audioId, chapter: 1, seconds: 60 },
      50,
    );
    expect(result.change.entries.every((entry) => entry.previous === undefined)).toBe(true);
    expect(result.data.readingBookmarks).toHaveLength(3);
    const undone = undoAudiobookBookmark(result.data, result.change);
    expect(undone).toEqual(seededPrint);
    expect(undoAudiobookBookmark(undone, result.change)).toEqual(undone);
  });

  it('rejects undo of a missing edited bookmark and invalid input', () => {
    const { data, workId, printId, audioId } = seeded();
    const before = saveAudiobookBookmark(data, {
      workId,
      editionId: audioId,
      chapter: 2,
    });
    const result = saveAudiobookBookmarkReversible(before, {
      workId,
      editionId: audioId,
      chapter: 5,
    });
    expect(() => undoAudiobookBookmark({ ...data, readingBookmarks: [] }, result.change)).toThrow();
    expect(() =>
      saveAudiobookBookmarkReversible(data, { workId, editionId: printId, chapter: 1 }),
    ).toThrow();
    expect(() =>
      saveAudiobookBookmarkReversible(data, { workId, editionId: audioId, chapter: 0 }),
    ).toThrow();
    expect(() =>
      saveAudiobookBookmarkReversible(data, {
        workId,
        editionId: audioId,
        chapter: 1,
        seconds: -1,
      }),
    ).toThrow();
  });
  it('rejects reverting either half if a newer edit touched only seconds', () => {
    const { data, workId, audioId } = seeded();
    const edition = { workId, editionId: audioId };
    const before = saveAudiobookBookmark(data, { ...edition, chapter: 2, seconds: 120 }, 30);
    const edited = saveAudiobookBookmarkReversible(
      before,
      { ...edition, chapter: 3, seconds: 135 },
      40,
    );
    const advanced = saveReadingBookmark(
      edited.data,
      { ...edition, unit: 'seconds', position: 140 },
      40,
    );
    expect(() => undoAudiobookBookmark(advanced, edited.change)).toThrow(BookmarkReviewChanged);
    expect(readingBookmark(advanced, audioId, 'chapter')?.position).toBe(3);
    expect(readingBookmark(advanced, audioId, 'seconds')?.position).toBe(140);
  });
  it('does not overwrite a fresh chapter while saving a stale grouped draft', () => {
    const { data, workId, audioId } = seeded();
    const edition = { workId, editionId: audioId };
    const before = saveAudiobookBookmark(data, { ...edition, chapter: 2, seconds: 30 }, 30);
    const review = {
      chapter: readingBookmark(before, audioId, 'chapter'),
      seconds: readingBookmark(before, audioId, 'seconds'),
    };
    const advanced = saveAudiobookBookmark(before, { ...edition, chapter: 3, seconds: 31 }, 40);
    expect(() =>
      saveAudiobookBookmarkReversible(
        advanced,
        {
          ...edition,
          chapter: 4,
          seconds: 40,
        },
        50,
        review,
      ),
    ).toThrow(BookmarkReviewChanged);
    expect(readingBookmark(advanced, audioId, 'seconds')?.position).toBe(31);
  });
});
