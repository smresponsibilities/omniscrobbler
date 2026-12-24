import { describe, expect, it } from 'vitest';
import {
  addWork,
  journal,
  linkLibraryWork,
  removeLibraryLink,
  restoreLibraryLink,
} from './journal';

describe('reversible Library identity unlink', () => {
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
    data = linkLibraryWork(data, { key: 'trakt:1', kind: 'movie', workId });
    data = linkLibraryWork(data, { key: 'simkl:2', kind: 'movie', workId });
    return data;
  }
  it('unlinks an identity and restores it at the same position', () => {
    const data = seeded();
    const result = removeLibraryLink(data, 'trakt:1');
    expect(result.removed).toEqual({
      link: { key: 'trakt:1', kind: 'movie', workId: data.works[0]!.id },
      index: 0,
    });
    expect(result.data.libraryLinks).toHaveLength(1);
    expect(restoreLibraryLink(result.data, result.removed!)).toEqual(data);
  });
  it('returns no removed link for an unknown key', () => {
    const data = seeded();
    const result = removeLibraryLink(data, 'missing');
    expect(result.removed).toBeUndefined();
    expect(result.data).toEqual(data);
  });
  it('rejects restoring a duplicate or a link with a removed work', () => {
    const data = seeded();
    const result = removeLibraryLink(data, 'trakt:1');
    const restored = restoreLibraryLink(result.data, result.removed!);
    expect(() => restoreLibraryLink(restored, result.removed!)).toThrow();
    const orphaned = {
      ...result.removed!,
      link: { ...result.removed!.link, workId: 'missing' },
    };
    expect(() => restoreLibraryLink(result.data, orphaned)).toThrow();
  });
});
