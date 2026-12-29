import { describe, expect, it } from 'vitest';
import {
  changeReviewedLibraryLink,
  deleteWork,
  journal,
  LibraryLinkChanged,
  libraryLinkReviewMatches,
  libraryTargetMatches,
  linkLibraryWork,
  removeEdition,
  reviewLibraryLink,
  reviewLibraryTarget,
  saveEdition,
  undoReviewedLibraryLink,
  type Journal,
} from './journal';

const key = 'synthetic-source';
const row = (workId: string, editionId?: string) => ({
  key,
  kind: 'novel' as const,
  workId,
  ...(editionId && { editionId }),
});
const start = () =>
  journal({
    version: 1,
    works: ['a', 'b', 'c'].map((id) => ({
      id,
      title: id,
      creator: 'Fixture',
      edition: '',
      note: 'Private note',
      category: 'book',
      status: 'active',
    })),
    editions: [
      { id: 'a-print', workId: 'a', label: 'Print', format: 'print', isbn: '9780306406157' },
      { id: 'a-ebook', workId: 'a', label: 'eBook', format: 'ebook' },
    ],
    edges: [],
    occurrences: [],
    libraryLinks: [{ ...row('a', 'a-print') }, { ...row('b'), key: 'independent' }],
  });
function target(data: Journal, workId: string, editionId?: string) {
  return reviewLibraryTarget(data, row(workId, editionId))!;
}

describe('exact Library mapping reviews and Undo', () => {
  it('retains a valid authorization across unrelated links, private notes and work status edits', () => {
    const data = start();
    const current = reviewLibraryLink(data, key);
    const wanted = target(data, 'b');
    const unrelated = {
      ...data,
      works: data.works.map((work) => ({ ...work, note: 'New private note' })),
      libraryLinks: [...data.libraryLinks!, { ...row('c'), key: 'another' }],
    };
    const next = changeReviewedLibraryLink(unrelated, current, wanted);
    expect(next.data.libraryLinks).toContainEqual(row('b'));
    expect(next.data.libraryLinks).toContainEqual({ ...row('c'), key: 'another' });
    expect(undoReviewedLibraryLink(next.data, next.undo!)).toEqual(unrelated);
    expect(structuredClone(next.undo)).toEqual(next.undo);
  });

  it('rejects both queued save and unlink when another tab has replaced the displayed mapping', () => {
    const data = start();
    const current = reviewLibraryLink(data, key);
    const newer = linkLibraryWork(data, row('c'));
    expect(libraryLinkReviewMatches(newer, current)).toBe(false);
    for (const desired of [target(data, 'b'), null])
      expect(() => changeReviewedLibraryLink(newer, current, desired)).toThrow(LibraryLinkChanged);
    expect(newer.libraryLinks).toContainEqual(row('c'));
  });

  it('rejects same-ID work or edition repurpose and missing explicit editions or works', () => {
    const data = start();
    const current = reviewLibraryLink(data, key);
    const intended = target(data, 'a', 'a-ebook');
    const repurposed = saveEdition(
      data,
      { ...data.editions![1]!, isbn: '9780140328721' },
      'a-ebook',
    );
    const removed = removeEdition(data, 'a-ebook');
    for (const newer of [repurposed, removed]) {
      expect(libraryTargetMatches(newer, intended)).toBe(false);
      expect(() => changeReviewedLibraryLink(newer, current, intended)).toThrow(LibraryLinkChanged);
    }
    const renamed = {
      ...data,
      works: data.works.map((work) =>
        work.id === 'b' ? { ...work, title: 'Other identity' } : work,
      ),
    };
    for (const newer of [renamed, deleteWork(data, 'b')])
      expect(() => changeReviewedLibraryLink(newer, current, target(data, 'b'))).toThrow(
        LibraryLinkChanged,
      );
    expect(
      changeReviewedLibraryLink(repurposed, current, target(repurposed, 'a', 'a-ebook')).data
        .libraryLinks,
    ).toContainEqual(row('a', 'a-ebook'));
  });

  it('cannot undo over a later saved/recreated mapping or resurrect a now different original edition', () => {
    const data = start();
    const current = reviewLibraryLink(data, key);
    const edit = changeReviewedLibraryLink(data, current, target(data, 'b'));
    const unlink = changeReviewedLibraryLink(data, current, null);
    for (const change of [edit, unlink]) {
      const peer = linkLibraryWork(change.data, row('c'));
      expect(() => undoReviewedLibraryLink(peer, change.undo!)).toThrow(LibraryLinkChanged);
      const repurposed = saveEdition(
        change.data,
        {
          ...change.data.editions![0]!,
          isbn: '9780140328721',
        },
        'a-print',
      );
      expect(() => undoReviewedLibraryLink(repurposed, change.undo!)).toThrow(LibraryLinkChanged);
      expect(undoReviewedLibraryLink(change.data, change.undo!)).toEqual(data);
    }
  });
});
