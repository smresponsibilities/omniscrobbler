import { describe, expect, it } from 'vitest';
import { addOccurrence, addWork, addWorkReversible, journal, undoWorkAdd } from './journal';

describe('reversible work add', () => {
  const fields = {
    title: 'Work',
    category: 'film' as const,
    creator: '',
    edition: '',
    status: 'planned' as const,
    note: '',
  };
  it('adds a work and undoes it', () => {
    const data = addWorkReversible(journal(undefined), fields);
    expect(data.added).toEqual(data.data.works[0]);
    expect(undoWorkAdd(data.data, data.added)).toEqual(journal(undefined));
  });
  it('removes only the chosen work and ignores unknown IDs', () => {
    let data = journal(undefined);
    const one = addWorkReversible(data, fields);
    data = one.data;
    const two = addWorkReversible(data, { ...fields, title: 'Other' });
    const undone = undoWorkAdd(two.data, one.added);
    expect(undone.works).toEqual([two.data.works[1]]);
    expect(undoWorkAdd(undone, { ...one.added, id: 'missing' })).toEqual(undone);
  });
  it('still rejects invalid work details', () => {
    expect(() => addWorkReversible(journal(undefined), { ...fields, title: ' ' })).toThrow();
  });
  it('leaves dependent records untouched when another work is undone', () => {
    let data = addWork(journal(undefined), fields);
    const kept = data.works[0]!;
    const added = addWorkReversible(data, { ...fields, title: 'Other' });
    data = added.data;
    const undone = undoWorkAdd(data, added.added);
    expect(undone.works.map((work) => work.id)).toEqual([kept.id]);
  });
  it('never removes a work which another tab edited after its addition', () => {
    const added = addWorkReversible(journal(undefined), fields);
    const edited = { ...added.data, works: [{ ...added.added, note: 'Later private details' }] };
    expect(() => undoWorkAdd(edited, added.added)).toThrow('This work changed');
    expect(edited.works[0]!.note).toBe('Later private details');
  });
  it('rejects undo when a dependent record references the work', () => {
    const id = addWorkReversible(journal(undefined), fields).added;
    const data = addWork(journal(undefined), fields);
    const kept = data.works[0]!;
    const linked = addOccurrence(data, {
      workId: kept.id,
      date: '2026-01-02',
      minutes: 5,
      completed: false,
    });
    expect(() => undoWorkAdd(linked, kept)).toThrow();
    expect(id).toBeTruthy();
  });
});
