import { describe, expect, it } from 'vitest';
import {
  addWork,
  journal,
  addOccurrence,
  saveEdition,
  removeEdition,
  removeEditionReversible,
  restoreEdition,
} from './journal';

describe('reversible edition removal', () => {
  const fields = {
    title: 'Book',
    category: 'book' as const,
    creator: 'Author',
    edition: 'First',
    status: 'planned' as const,
    note: '',
  };
  function seeded() {
    let data = addWork(journal(undefined), fields);
    const workId = data.works[0]!.id;
    data = saveEdition(data, { workId, label: 'Print', format: 'print' });
    data = saveEdition(data, { workId, label: 'Ebook', format: 'ebook' });
    return data;
  }
  it('removes an unreferenced edition and restores it at the same position', () => {
    const data = seeded();
    const target = data.editions![1]!;
    const result = removeEditionReversible(data, target.id);
    expect(result.removed).toEqual({ edition: target, index: 1 });
    expect(result.data.editions).toHaveLength(1);
    expect(restoreEdition(result.data, result.removed!)).toEqual(data);
  });
  it('returns no removed edition for an unknown id', () => {
    const data = seeded();
    const result = removeEditionReversible(data, 'missing');
    expect(result.removed).toBeUndefined();
    expect(result.data).toEqual(data);
  });
  it('still refuses to remove a referenced edition', () => {
    let data = seeded();
    const workId = data.works[0]!.id;
    const editionId = data.editions![0]!.id;
    data = addOccurrence(data, {
      workId,
      editionId,
      date: '2026-12-09',
      minutes: 15,
      completed: false,
    });
    expect(() => removeEditionReversible(data, editionId)).toThrow();
  });
  it('rejects restoring a duplicate edition or one whose work is missing', () => {
    const data = seeded();
    const target = data.editions![0]!;
    const result = removeEditionReversible(data, target.id);
    const restored = restoreEdition(result.data, result.removed!);
    expect(() => restoreEdition(restored, result.removed!)).toThrow();
    const orphaned = { ...result.removed!, edition: { ...target, workId: 'missing' } };
    expect(() => restoreEdition(result.data, orphaned)).toThrow();
  });
  it('keeps removeEdition behavior unchanged', () => {
    const data = seeded();
    const target = data.editions![0]!;
    expect(removeEdition(data, target.id).editions).toHaveLength(1);
  });
});
