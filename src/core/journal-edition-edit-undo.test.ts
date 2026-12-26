import { describe, expect, it } from 'vitest';
import { addWork, journal, saveEdition, saveEditionReversible, undoEditionSave } from './journal';

describe('reversible edition edit', () => {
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
  it('restores the exact prior edition after an edit', () => {
    const data = seeded();
    const target = data.editions![1]!;
    const result = saveEditionReversible(
      data,
      { workId: target.workId, label: 'Ebook rev', format: 'pdf' },
      target.id,
    );
    expect(result.previous).toEqual({ edition: target, index: 1 });
    expect(result.data.editions![1]).toMatchObject({ label: 'Ebook rev', format: 'pdf' });
    expect(undoEditionSave(result.data, result.previous!)).toEqual(data);
  });
  it('has no previous edition when saving a new one and rejects a missing one on undo', () => {
    const data = seeded();
    const workId = data.works[0]!.id;
    const added = saveEditionReversible(data, { workId, label: 'Audio', format: 'audiobook' });
    expect(added.previous).toBeUndefined();
    expect(added.data.editions).toHaveLength(3);
    expect(() =>
      undoEditionSave({ ...data, editions: [] }, { edition: data.editions![0]!, index: 0 }),
    ).toThrow();
  });
});
