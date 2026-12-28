import { beforeEach, describe, expect, it, vi } from 'vitest';

const { store } = vi.hoisted(() => ({ store: new Map<string, unknown>() }));

vi.mock('wxt/browser', async () => ({
  browser: {
    storage: (await import('../test/fake-storage')).fakeStorage(store),
  },
}));

import {
  LIBRARY_KEY,
  loadPersonalEntries,
  personalEntrySnapshot,
  removePersonalEntryReversible,
  restorePersonalEntry,
  savePersonalEntry,
  StalePersonalEntryError,
  type PersonalEntry,
} from './library';

function entry(key: string, fields: Partial<PersonalEntry> = {}): PersonalEntry {
  return {
    key,
    title: 'Title',
    favourite: false,
    note: '',
    reminder: '',
    ...fields,
  };
}

beforeEach(() => store.clear());

describe('undo personal library detail removal', () => {
  it('removes one entry and restores it at the same position', async () => {
    const first = entry('first', { favourite: true });
    const second = entry('second', {
      rating: 8,
      note: 'Private',
      reminder: '2026-12-31',
      tags: ['To watch'],
    });
    const third = entry('third', { note: 'Keep' });
    await savePersonalEntry(first);
    await savePersonalEntry(second);
    await savePersonalEntry(third);
    const removed = await removePersonalEntryReversible('second', second);
    expect(removed).toEqual({ entry: second, index: 1 });
    expect((await loadPersonalEntries()).map((row) => row.key)).toEqual(['first', 'third']);
    await restorePersonalEntry(removed!);
    expect(await loadPersonalEntries()).toEqual([first, second, third]);
  });

  it('returns no removed entry for an unknown key and leaves storage unchanged', async () => {
    const first = entry('first', { note: 'Keep' });
    await savePersonalEntry(first);
    expect(await removePersonalEntryReversible('missing', undefined)).toBeUndefined();
    expect(store.get(LIBRARY_KEY)).toEqual([first]);
  });

  it('rejects a stale delete without removing a newer same-key note or changing unrelated rows', async () => {
    const old = entry('first', { note: 'Original', tags: ['Original'] });
    const reviewed = personalEntrySnapshot(old);
    const changed = { ...old, note: 'New note', tags: ['New tag'] };
    const other = entry('other', { note: 'Keep' });
    await savePersonalEntry(changed);
    await savePersonalEntry(other);
    await expect(removePersonalEntryReversible(old.key, reviewed)).rejects.toThrow(
      StalePersonalEntryError,
    );
    expect(await loadPersonalEntries()).toEqual([changed, other]);
    expect(await removePersonalEntryReversible(old.key, changed)).toEqual({
      entry: changed,
      index: 0,
    });
    expect(await loadPersonalEntries()).toEqual([other]);
  });

  it('refuses a removed or recreated row after a confirmation taken from the old one', async () => {
    const old = entry('first', { note: 'Old note' });
    await expect(removePersonalEntryReversible(old.key, old)).rejects.toThrow(
      StalePersonalEntryError,
    );
    await savePersonalEntry({ ...old, reminder: '2026-12-31' });
    await expect(removePersonalEntryReversible(old.key, old)).rejects.toThrow(
      StalePersonalEntryError,
    );
  });

  it('rejects a restore when the key already exists or the entry is invalid', async () => {
    const saved = entry('first', { note: 'Keep' });
    await savePersonalEntry(saved);
    const removed = await removePersonalEntryReversible('first', saved);
    expect(removed).toEqual({ entry: saved, index: 0 });
    await savePersonalEntry(saved);
    await expect(restorePersonalEntry(removed!)).rejects.toThrow();
    await expect(
      restorePersonalEntry({
        entry: { ...saved, rating: 11 },
        index: 0,
      }),
    ).rejects.toThrow();
  });
});
