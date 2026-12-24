import { describe, expect, it } from 'vitest';
import { addWork, journal, editWorkReversible, undoWorkEdit } from './journal';

describe('reversible work metadata edit', () => {
  const fields = {
    title: 'Old title',
    category: 'book' as const,
    creator: 'Old author',
    edition: 'First',
    status: 'planned' as const,
    note: 'Old note',
  };
  it('restores the exact prior metadata after an edit', () => {
    const data = addWork(journal(undefined), fields);
    const id = data.works[0]!.id;
    const result = editWorkReversible(data, id, {
      title: 'New title',
      creator: 'New author',
      edition: 'Second',
      note: 'New note',
    });
    expect(result.data.works[0]).toMatchObject({ title: 'New title', creator: 'New author' });
    expect(undoWorkEdit(result.data, id, result.previous!)).toEqual(data);
  });
  it('rejects editing or restoring a missing work', () => {
    const data = addWork(journal(undefined), fields);
    expect(() =>
      editWorkReversible(data, 'missing', {
        title: 'New',
        creator: '',
        edition: '',
        note: '',
      }),
    ).toThrow();
    const id = data.works[0]!.id;
    const result = editWorkReversible(data, id, {
      title: 'New',
      creator: '',
      edition: '',
      note: '',
    });
    const deleted = { ...data, works: [] };
    expect(() => undoWorkEdit(deleted, id, result.previous!)).toThrow();
  });
});
