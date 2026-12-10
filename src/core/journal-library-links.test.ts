import { describe, expect, it } from 'vitest';
import {
  addWork,
  deleteWork,
  journal,
  journalExport,
  linkLibraryWork,
  removeEdition,
  saveEdition,
  unlinkLibraryWork,
} from './journal';

describe('explicit local work links', () => {
  it('allows multiple captured identities for a work without rewriting either source', () => {
    const base = addWork(journal(undefined), {
      title: 'Book',
      creator: '',
      category: 'book',
      edition: '',
      note: '',
      status: 'active',
    });
    const workId = base.works[0]!.id;
    const data = saveEdition(base, { workId, label: 'Edition', format: 'print' });
    const editionId = data.editions![0]!.id;
    const first = linkLibraryWork(data, { key: 'provider-a', kind: 'novel', workId, editionId });
    const next = linkLibraryWork(first, { key: 'provider-b', kind: 'novel', workId });
    expect(next.libraryLinks).toHaveLength(2);
    expect(next.works).toEqual(base.works);
    expect(next.occurrences).toEqual([]);
    expect(journalExport(next)).not.toHaveProperty('libraryLinks');
    expect(journalExport(next, true).libraryLinks).toHaveLength(2);
    expect(() => removeEdition(next, editionId)).toThrow();
    expect(unlinkLibraryWork(next, 'provider-a').libraryLinks).toHaveLength(1);
    expect(deleteWork(next, workId).libraryLinks).toEqual([]);
  });

  it('rejects incompatible categories and unrelated editions', () => {
    const data = addWork(journal(undefined), {
      title: 'Book',
      creator: '',
      category: 'book',
      edition: '',
      note: '',
      status: 'active',
    });
    const workId = data.works[0]!.id;
    expect(() => linkLibraryWork(data, { key: 'film', kind: 'movie', workId })).toThrow();
    expect(() =>
      linkLibraryWork(data, { key: 'book', kind: 'novel', workId, editionId: 'missing' }),
    ).toThrow();
  });
});
