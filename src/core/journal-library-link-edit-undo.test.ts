import { describe, expect, it } from 'vitest';
import {
  addWork,
  journal,
  linkLibraryWork,
  saveEdition,
  saveLibraryLinkReversible,
  undoLibraryLinkSave,
} from './journal';

describe('reversible Library identity link edit', () => {
  const fields = {
    title: 'Film',
    category: 'film' as const,
    creator: '',
    edition: '',
    status: 'planned' as const,
    note: '',
  };
  function seeded() {
    let data = addWork(journal(undefined), fields);
    const workId = data.works[0]!.id;
    data = addWork(data, { ...fields, title: 'Film 2' });
    const otherId = data.works[1]!.id;
    data = linkLibraryWork(data, { key: 'trakt:1', kind: 'movie', workId });
    data = linkLibraryWork(data, { key: 'simkl:2', kind: 'movie', workId });
    return { data, workId, otherId };
  }
  it('restores the exact prior link at its position after an edit', () => {
    const { data, otherId } = seeded();
    const before = data.libraryLinks![0]!;
    const result = saveLibraryLinkReversible(data, {
      key: 'trakt:1',
      kind: 'movie',
      workId: otherId,
    });
    expect(result.previous).toEqual({ link: before, index: 0 });
    expect(result.data.libraryLinks).toEqual([
      { key: 'simkl:2', kind: 'movie', workId: before.workId },
      { key: 'trakt:1', kind: 'movie', workId: otherId },
    ]);
    expect(undoLibraryLinkSave(result.data, result.previous!)).toEqual(data);
  });
  it('keeps an edition edit reversible', () => {
    const { data } = seeded();
    let withBook = addWork(data, { ...fields, title: 'Book', category: 'book' });
    const bookId = withBook.works[2]!.id;
    withBook = saveEdition(withBook, { workId: bookId, label: 'Print', format: 'print' });
    const editionId = withBook.editions![0]!.id;
    const linked = linkLibraryWork(withBook, {
      key: 'kindle:3',
      kind: 'novel',
      workId: bookId,
    });
    const before = linked.libraryLinks!.at(-1)!;
    const result = saveLibraryLinkReversible(linked, {
      key: 'kindle:3',
      kind: 'novel',
      workId: bookId,
      editionId,
    });
    expect(result.previous).toEqual({ link: before, index: 2 });
    expect(result.data.libraryLinks!.at(-1)!.editionId).toBe(editionId);
    expect(undoLibraryLinkSave(result.data, result.previous!)).toEqual(linked);
  });
  it('has no previous link for a new link and rejects undo of a missing one', () => {
    const { data, workId, otherId } = seeded();
    const added = saveLibraryLinkReversible(data, {
      key: 'neodb:4',
      kind: 'movie',
      workId: otherId,
    });
    expect(added.previous).toBeUndefined();
    const removed = { link: { key: 'trakt:1', kind: 'movie' as const, workId }, index: 0 };
    const without = {
      ...data,
      libraryLinks: data.libraryLinks!.filter((row) => row.key !== 'trakt:1'),
    };
    expect(() => undoLibraryLinkSave(without, removed)).toThrow();
  });
  it('rejects undo when the prior work or edition no longer exists', () => {
    const { data, otherId } = seeded();
    const before = data.libraryLinks![0]!;
    const result = saveLibraryLinkReversible(data, {
      key: 'trakt:1',
      kind: 'movie',
      workId: otherId,
    });
    const orphaned = {
      ...result.data,
      works: result.data.works.filter((work) => work.id !== before.workId),
    };
    expect(() => undoLibraryLinkSave(orphaned, result.previous!)).toThrow();
  });
});
