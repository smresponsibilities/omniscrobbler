import { describe, expect, it } from 'vitest';
import { parseLibraryTags, validatePersonalEntry } from './library';

describe('library collections', () => {
  it('normalizes and deduplicates case-insensitive tags', () => {
    expect(parseLibraryTags(' Sci-fi, sci-fi, To watch, , ')).toEqual(['Sci-fi', 'To watch']);
  });

  it('rejects excessive or non-printable tags', () => {
    expect(() => parseLibraryTags('x'.repeat(41))).toThrow();
    expect(() =>
      parseLibraryTags(Array.from({ length: 13 }, (_, i) => String(i)).join(',')),
    ).toThrow();
    expect(() => parseLibraryTags('a\nb')).toThrow();
  });

  it('accepts existing entries and rejects duplicate stored tags', () => {
    const entry = { key: 'test', title: 'Title', favourite: false, note: '', reminder: '' };
    expect(validatePersonalEntry(entry)).toBe(true);
    expect(validatePersonalEntry({ ...entry, tags: ['A', 'a'] })).toBe(false);
    expect(validatePersonalEntry({ ...entry, tags: ['A'] })).toBe(true);
  });
});
