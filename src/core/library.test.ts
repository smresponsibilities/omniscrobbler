import { describe, expect, it } from 'vitest';
import type { ScrobbleEvent } from '../types';
import {
  collectLibraryTitle,
  libraryKey,
  validatePersonalEntry,
  type LibraryTitle,
} from './library';

function occurrence(id: string, url: string, connectorId = 'generic-video'): ScrobbleEvent {
  return {
    id,
    state: {
      connectorId,
      kind: 'movie',
      url,
      rawTitle: 'Same title',
      paused: false,
      progress: 0,
      capturedAt: 1,
    },
    createdAt: 1,
    attempts: 0,
    status: 'pending',
    delivered: {},
  };
}

describe('personal library identity', () => {
  it('never merges unverified titles by their display name', () => {
    const a = occurrence('a', 'https://example.org/watch');
    const b = occurrence('b', 'https://example.org/watch');
    expect(libraryKey(a)).not.toBe(libraryKey(b));
  });

  it('groups repeat views of the same known video, not another video', () => {
    const a = occurrence('a', 'https://youtube.com/watch?v=abcdefghijk', 'youtube');
    const b = occurrence('b', 'https://youtube.com/watch?v=abcdefghijk&t=20', 'youtube');
    const c = occurrence('c', 'https://youtube.com/watch?v=12345678901', 'youtube');
    expect(libraryKey(a)).toBe(libraryKey(b));
    expect(libraryKey(a)).not.toBe(libraryKey(c));
  });

  it('separates starts from completion and ignores cancelled rows', () => {
    const a = occurrence('a', 'https://youtube.com/watch?v=abcdefghijk', 'youtube');
    const titles = new Map<string, LibraryTitle>();
    collectLibraryTitle(titles, { ...a, startedOnly: true });
    collectLibraryTitle(titles, { ...a, id: 'b' });
    collectLibraryTitle(titles, { ...a, id: 'c', lastError: 'Cancelled by user' });
    expect(titles.get(libraryKey(a))).toMatchObject({ started: 1, completed: 1 });
  });

  it('validates rating, note and actual calendar dates', () => {
    const entry = { key: 'key', title: 'Title', favourite: true, note: '', reminder: '' };
    expect(validatePersonalEntry(entry)).toBe(true);
    expect(validatePersonalEntry({ ...entry, rating: 11 })).toBe(false);
    expect(validatePersonalEntry({ ...entry, note: 'x'.repeat(2001) })).toBe(false);
    expect(validatePersonalEntry({ ...entry, reminder: '2026-02-30' })).toBe(false);
    expect(validatePersonalEntry({ ...entry, reminder: '2026-12-31', rating: 8 })).toBe(true);
  });
});
