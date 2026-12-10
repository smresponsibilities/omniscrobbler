import { describe, expect, it } from 'vitest';
import { saveBookmark } from './pdf-bookmarks';

describe('manual PDF bookmarks', () => {
  it('uses stable local identity, not title matching, and permits backwards resume', () => {
    const fields = { title: 'Book', edition: 'First', page: 80, pages: 100 };
    const rows = saveBookmark([], fields);
    const id = rows[0]!.id;
    const next = saveBookmark(rows, { ...fields, page: 20 }, id);
    expect(next).toHaveLength(1);
    expect(next[0]).toMatchObject({ id, page: 20 });
    expect(saveBookmark(next, { ...fields, edition: 'Second' })).toHaveLength(2);
  });
  it('rejects invalid bounds and does not fabricate completion or reading time', () => {
    const fields = { title: 'Book', edition: '', page: 10, pages: 10 };
    const rows = saveBookmark([], fields);
    expect(rows[0]).not.toHaveProperty('completed');
    expect(rows[0]).not.toHaveProperty('dwellMs');
    expect(() => saveBookmark(rows, { ...fields, page: 11 })).toThrow();
    expect(() => saveBookmark(rows, { ...fields, page: 1.5 })).toThrow();
  });
});
