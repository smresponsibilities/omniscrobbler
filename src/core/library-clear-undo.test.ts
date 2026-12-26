import { beforeEach, describe, expect, it, vi } from 'vitest';

const { store } = vi.hoisted(() => ({ store: new Map<string, unknown>() }));

vi.mock('wxt/browser', async () => ({
  browser: {
    storage: (await import('../test/fake-storage')).fakeStorage(store),
  },
}));

import {
  clearPersonalEntriesReversible,
  loadPersonalEntries,
  savePersonalEntry,
  undoClearPersonalEntries,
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

describe('undo clearing personal library details', () => {
  it('restores all cleared entries in order and rejects a second undo', async () => {
    const first = entry('first', { favourite: true });
    const second = entry('second', { rating: 9, note: 'Private', tags: ['Keep'] });
    await savePersonalEntry(first);
    await savePersonalEntry(second);
    const cleared = await clearPersonalEntriesReversible();
    expect(cleared).toEqual([first, second]);
    expect(await loadPersonalEntries()).toEqual([]);
    await undoClearPersonalEntries(cleared);
    expect(await loadPersonalEntries()).toEqual([first, second]);
    await expect(undoClearPersonalEntries(cleared)).rejects.toThrow();
  });

  it('does not overwrite entries added after the clear', async () => {
    await savePersonalEntry(entry('first', { note: 'Keep' }));
    const cleared = await clearPersonalEntriesReversible();
    const added = entry('added', { rating: 5 });
    await savePersonalEntry(added);
    await expect(undoClearPersonalEntries(cleared)).rejects.toThrow();
    expect(await loadPersonalEntries()).toEqual([added]);
  });

  it('handles an empty clear and rejects an invalid snapshot', async () => {
    expect(await clearPersonalEntriesReversible()).toEqual([]);
    await undoClearPersonalEntries([]);
    expect(await loadPersonalEntries()).toEqual([]);
    await expect(undoClearPersonalEntries([entry('bad', { rating: 11 })])).rejects.toThrow();
    await expect(undoClearPersonalEntries([entry('same'), entry('same')])).rejects.toThrow();
  });
});
