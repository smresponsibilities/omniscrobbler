import { describe, expect, it } from 'vitest';
import {
  addWork,
  journal,
  addOccurrence,
  removeOccurrence,
  restoreOccurrence,
  saveEdition,
} from './journal';

describe('reversible manual sessions', () => {
  const fields = {
    title: 'Work',
    category: 'music' as const,
    creator: 'Artist',
    edition: 'Edition',
    status: 'planned' as const,
    note: '',
  };
  function seeded() {
    let data = addWork(journal(undefined), fields);
    const workId = data.works[0]!.id;
    data = addOccurrence(data, { workId, date: '2026-12-09', minutes: 15, completed: false });
    data = addOccurrence(data, { workId, date: '2026-12-10', minutes: 20, completed: true });
    data = addOccurrence(data, { workId, date: '2026-12-11', minutes: 25, completed: false });
    return data;
  }
  it('removes a session and restores it at the same position', () => {
    const data = seeded();
    const target = data.occurrences[1]!;
    const result = removeOccurrence(data, target.id);
    expect(result.removed).toEqual({ occurrence: target, index: 1 });
    expect(result.data.occurrences).toHaveLength(2);
    expect(restoreOccurrence(result.data, result.removed!)).toEqual(data);
  });
  it('returns no removed row for an unknown id', () => {
    const data = seeded();
    const result = removeOccurrence(data, 'missing');
    expect(result.removed).toBeUndefined();
    expect(result.data).toEqual(data);
  });
  it('guards stale removal and restores plain data while preserving an independent note edit', () => {
    const data = seeded();
    const viewed = data.occurrences[0]!;
    const changed = {
      ...data,
      occurrences: [{ ...viewed, minutes: 18 }, ...data.occurrences.slice(1)],
    };
    expect(() => removeOccurrence(changed, viewed.id, viewed)).toThrow('changed elsewhere');
    const { data: rest, removed } = removeOccurrence(data, viewed.id, viewed);
    const withNote = { ...rest, works: [{ ...rest.works[0]!, note: 'Newer note' }] };
    const receipt = { ...removed!, occurrence: new Proxy(removed!.occurrence, {}) };
    const restored = restoreOccurrence(withNote, receipt);
    expect(structuredClone(restored)).toEqual({ ...data, works: withNote.works });
  });

  it('does not reattach old activity to a repurposed edition, but allows a harmless rename', () => {
    let data = addWork(journal(undefined), { ...fields, category: 'book' });
    const workId = data.works[0]!.id;
    data = saveEdition(data, { workId, label: 'Print', format: 'print' });
    const edition = data.editions![0]!;
    data = addOccurrence(data, {
      workId,
      editionId: edition.id,
      date: '2026-12-09',
      minutes: 20,
      completed: false,
    });
    const { data: rest, removed } = removeOccurrence(data, data.occurrences[0]!.id);
    const changed = saveEdition(rest, { ...edition, format: 'pdf' }, edition.id);
    expect(() => restoreOccurrence(changed, removed!)).toThrow('edition changed');
    const renamed = saveEdition(rest, { ...edition, label: 'Second printing label' }, edition.id);
    expect(restoreOccurrence(renamed, removed!).occurrences).toEqual(data.occurrences);
  });

  it('rejects restoring a duplicate id or a row whose work was deleted', () => {
    const data = seeded();
    const target = data.occurrences[0]!;
    const result = removeOccurrence(data, target.id);
    const restored = restoreOccurrence(result.data, result.removed!);
    expect(() => restoreOccurrence(restored, result.removed!)).toThrow();
    const orphaned = { ...result.removed!, occurrence: { ...target, workId: 'missing' } };
    expect(() => restoreOccurrence(result.data, orphaned)).toThrow();
  });
});
