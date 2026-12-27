import { beforeEach, describe, expect, it, vi } from 'vitest';

const { store } = vi.hoisted(() => ({ store: new Map<string, unknown>() }));

vi.mock('wxt/browser', async () => ({
  browser: {
    storage: (await import('../test/fake-storage')).fakeStorage(store),
  },
}));

import {
  loadPersonalEntries,
  removePersonalEntry,
  savePersonalEntry,
  savePersonalEntryReversible,
  StalePersonalEntryError,
  undoPersonalEntrySave,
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

describe('undo personal library detail edit', () => {
  it('restores the exact prior entry after an edit', async () => {
    const first = entry('first', { note: 'Keep' });
    const second = entry('second', {
      rating: 8,
      note: 'Private',
      reminder: '2026-12-31',
      tags: ['To watch'],
    });
    const third = entry('third', { favourite: true });
    await savePersonalEntry(first);
    await savePersonalEntry(second);
    await savePersonalEntry(third);
    const result = await savePersonalEntryReversible(
      entry('second', { favourite: true, note: 'Changed', tags: ['Done'] }),
      second,
    );
    expect(result.previous).toEqual({ entry: second, index: 1 });
    expect((await loadPersonalEntries()).find((row) => row.key === 'second')).toMatchObject({
      favourite: true,
      note: 'Changed',
      tags: ['Done'],
    });
    await undoPersonalEntrySave(result);
    expect(await loadPersonalEntries()).toEqual([first, second, third]);
  });

  it('has no prior entry for a new entry and undo removes only that entry', async () => {
    const first = entry('first', { note: 'Keep' });
    await savePersonalEntry(first);
    const result = await savePersonalEntryReversible(entry('new', { rating: 7 }), undefined);
    expect(result.previous).toBeUndefined();
    expect((await loadPersonalEntries()).map((row) => row.key)).toEqual(['first', 'new']);
    await undoPersonalEntrySave(result);
    expect(await loadPersonalEntries()).toEqual([first]);
    await undoPersonalEntrySave(result);
    expect(await loadPersonalEntries()).toEqual([first]);
  });

  it('rejects undo when the edited entry is missing and rejects invalid saves', async () => {
    const saved = entry('first', { note: 'Keep' });
    await savePersonalEntry(saved);
    const result = await savePersonalEntryReversible(entry('first', { note: 'Changed' }), saved);
    store.set('personal-library', []);
    await expect(undoPersonalEntrySave(result)).rejects.toThrow();
    await expect(
      savePersonalEntryReversible(entry('bad', { rating: 11 }), undefined),
    ).rejects.toThrow();
  });

  it('does not resurrect a deleted note or overwrite another editor from a stale title form', async () => {
    const reviewed = entry('first', { note: 'Private' });
    await savePersonalEntry(reviewed);
    await removePersonalEntry(reviewed.key);
    await expect(savePersonalEntryReversible({ ...reviewed, rating: 8 }, reviewed)).rejects.toThrow(
      StalePersonalEntryError,
    );
    expect(await loadPersonalEntries()).toEqual([]);
    const fresh = entry('first', { note: 'New and private' });
    await savePersonalEntry(fresh);
    await expect(savePersonalEntryReversible({ ...reviewed, rating: 8 }, reviewed)).rejects.toThrow(
      StalePersonalEntryError,
    );
    expect(await loadPersonalEntries()).toEqual([fresh]);
  });

  it('refuses Undo after a newer note is saved but can undo this form clearing all fields', async () => {
    const reviewed = entry('first', { note: 'Private' });
    await savePersonalEntry(reviewed);
    const change = await savePersonalEntryReversible({ ...reviewed, rating: 8 }, reviewed);
    const updated = { ...reviewed, note: 'Keep latest' };
    await savePersonalEntry(updated);
    await expect(undoPersonalEntrySave(change)).rejects.toThrow(StalePersonalEntryError);
    expect(await loadPersonalEntries()).toEqual([updated]);
    const cleared = await savePersonalEntryReversible(entry('first'), updated);
    expect(await loadPersonalEntries()).toEqual([]);
    await undoPersonalEntrySave(cleared);
    expect(await loadPersonalEntries()).toEqual([updated]);
  });
});
