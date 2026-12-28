import { describe, expect, it } from 'vitest';
import {
  addOccurrence,
  addWork,
  journal,
  removeEditionReversible,
  restoreEdition,
  saveEdition,
  saveEditionReversible,
  undoEditionSave,
} from './journal';

describe('reversible edition edit', () => {
  function seeded() {
    let data = addWork(journal(undefined), {
      title: 'Book',
      category: 'book',
      creator: 'Author',
      edition: 'First',
      status: 'planned',
      note: '',
    });
    const workId = data.works[0]!.id;
    data = saveEdition(data, { workId, label: 'Print', format: 'print' });
    data = saveEdition(data, { workId, label: 'Ebook', format: 'ebook' });
    return data;
  }

  it('restores the exact prior edition, and never passes its UI proxy to storage', () => {
    const data = seeded();
    const target = data.editions![0]!;
    const result = saveEditionReversible(
      data,
      { workId: target.workId, label: 'Alt print', format: 'pdf' },
      target,
    );
    expect(result.edit).toEqual({
      previous: target,
      written: { ...target, label: 'Alt print', format: 'pdf' },
    });
    expect(result.data.editions![0]).toEqual(result.edit!.written);
    const fromView = { ...result.edit!, previous: new Proxy(result.edit!.previous, {}) };
    const restored = undoEditionSave(result.data, fromView);
    expect(structuredClone(restored)).toEqual(data);
  });

  it('does not overwrite a later Save, Undo, or Remove for the same edition', () => {
    const data = seeded();
    const target = data.editions![0]!;
    const first = saveEditionReversible(data, { ...target, label: 'First' }, target);
    const newer = saveEditionReversible(
      first.data,
      { ...target, label: 'Newer' },
      first.edit!.written,
    );
    expect(() => saveEditionReversible(newer.data, { ...target, label: 'Stale' }, target)).toThrow(
      'changed elsewhere',
    );
    expect(() => undoEditionSave(newer.data, first.edit!)).toThrow('Nothing was undone');
    expect(() => removeEditionReversible(newer.data, target.id, target)).toThrow('before removing');
    expect(newer.data.editions![0]!.label).toBe('Newer');
    expect(undoEditionSave(newer.data, newer.edit!)).toEqual(first.data);
  });

  it('preserves unrelated edition changes and does not issue an Undo for unchanged fields', () => {
    const data = seeded();
    const [target, unrelated] = data.editions!;
    const first = saveEditionReversible(data, { ...target!, label: 'First' }, target!);
    const rest = saveEdition(first.data, { ...unrelated!, label: 'Independent' }, unrelated!.id);
    const unchanged = saveEditionReversible(rest, first.edit!.written, first.edit!.written);
    expect(unchanged).toEqual({ data: rest });
    expect(undoEditionSave(rest, first.edit!).editions).toEqual([
      target,
      { ...unrelated, label: 'Independent' },
    ]);
  });

  it('will not repurpose an edition now linked to a session when undoing ISBN or format', () => {
    const data = seeded();
    const target = data.editions![0]!;
    const changed = saveEditionReversible(
      data,
      { ...target, format: 'audiobook', isbn: '9780140328721' },
      target,
    );
    const linked = addOccurrence(changed.data, {
      editionId: target.id,
      workId: target.workId,
      date: '2026-12-09',
      minutes: 15,
      completed: false,
    });
    expect(() => undoEditionSave(linked, changed.edit!)).toThrow('reference this edition');
    expect(linked.occurrences[0]?.editionId).toBe(target.id);
  });

  it('has no Undo edit receipt when created and rejects a missing target', () => {
    const data = seeded();
    const target = data.editions![0]!;
    const added = saveEditionReversible(data, {
      workId: target.workId,
      label: 'Audio',
      format: 'audiobook',
    });
    expect(added.edit).toBeUndefined();
    expect(added.data.editions).toHaveLength(3);
    expect(() =>
      undoEditionSave({ ...data, editions: [] }, { previous: target, written: target }),
    ).toThrow('Nothing was undone');
    const removed = removeEditionReversible(data, target.id, target);
    const fromView = { ...removed.removed!, edition: new Proxy(removed.removed!.edition, {}) };
    expect(structuredClone(restoreEdition(removed.data, fromView))).toEqual(data);
  });
});
