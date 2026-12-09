import { describe, expect, it } from 'vitest';
import {
  addWork,
  deleteWork,
  journal,
  journalExport,
  removeEdition,
  saveEdition,
  saveReadingBookmark,
  deleteReadingBookmark,
} from './journal';

describe('edition-specific bookmarks', () => {
  it('keeps edition positions independent, allows backwards movement and never logs a session', () => {
    let data = addWork(journal(undefined), {
      title: 'Book',
      category: 'book',
      creator: '',
      edition: '',
      status: 'active',
      note: '',
    });
    const workId = data.works[0]!.id;
    data = saveEdition(data, { workId, label: 'Print', format: 'print' });
    data = saveEdition(data, { workId, label: 'Audio', format: 'audiobook' });
    const [print, audio] = data.editions!;
    const bookmark = {
      workId,
      editionId: print!.id,
      unit: 'page' as const,
      position: 50,
      total: 100,
    };
    data = saveReadingBookmark(data, bookmark);
    const id = data.readingBookmarks![0]!.id;
    data = saveReadingBookmark(data, { ...bookmark, position: 20 });
    data = saveReadingBookmark(data, {
      workId,
      editionId: audio!.id,
      unit: 'seconds',
      position: 100,
    });
    expect(data.readingBookmarks).toHaveLength(2);
    expect(data.readingBookmarks?.find((row) => row.id === id)?.position).toBe(20);
    expect(data.occurrences).toEqual([]);
    expect(data.works[0]?.status).toBe('active');
    expect(journalExport(data)).not.toHaveProperty('readingBookmarks');
    expect(journalExport(data, true).readingBookmarks).toHaveLength(2);
    expect(() => removeEdition(data, print!.id)).toThrow();
    expect(() => saveReadingBookmark(data, { ...bookmark, position: 101 })).toThrow();
    expect(() => saveReadingBookmark(data, { ...bookmark, editionId: audio!.id })).toThrow();
    expect(deleteReadingBookmark(data, id).readingBookmarks).toHaveLength(1);
    expect(deleteWork(data, workId).readingBookmarks).toEqual([]);
  });
});
