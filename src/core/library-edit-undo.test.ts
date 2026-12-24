import { beforeEach, describe, expect, it, vi } from 'vitest';

const { store } = vi.hoisted(() => ({ store: new Map<string, unknown>() }));

vi.mock('wxt/browser', async () => ({
  browser: {
    storage: (await import('../test/fake-storage')).fakeStorage(store),
  },
}));

import {
  loadPersonalEntries,
  savePersonalEntry,
  savePersonalEntryReversible,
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
    const result = await savePersonalEntryReversible(entry('new', { rating: 7 }));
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
    const result = await savePersonalEntryReversible(entry('first', { note: 'Changed' }));
    store.set('personal-library', []);
    await expect(undoPersonalEntrySave(result)).rejects.toThrow();
    await expect(savePersonalEntryReversible(entry('bad', { rating: 11 }))).rejects.toThrow();
  });
});
