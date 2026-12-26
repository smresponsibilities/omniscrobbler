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
  removePersonalEntryReversible,
  restorePersonalEntry,
  savePersonalEntry,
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
    const removed = await removePersonalEntryReversible('second');
    expect(removed).toEqual({ entry: second, index: 1 });
    expect((await loadPersonalEntries()).map((row) => row.key)).toEqual(['first', 'third']);
    await restorePersonalEntry(removed!);
    expect(await loadPersonalEntries()).toEqual([first, second, third]);
  });

  it('returns no removed entry for an unknown key and leaves storage unchanged', async () => {
    const first = entry('first', { note: 'Keep' });
    await savePersonalEntry(first);
    expect(await removePersonalEntryReversible('missing')).toBeUndefined();
    expect(store.get(LIBRARY_KEY)).toEqual([first]);
  });

  it('rejects a restore when the key already exists or the entry is invalid', async () => {
    const saved = entry('first', { note: 'Keep' });
    await savePersonalEntry(saved);
    const removed = await removePersonalEntryReversible('first');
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
