import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Backend, ResolvedMedia } from '../types';

const { store, state } = vi.hoisted(() => ({
  store: new Map(),
  state: { allowed: true },
}));

vi.mock('wxt/browser', async () => ({
  browser: {
    storage: (await import('../test/fake-storage')).fakeStorage(store),
  },
}));

vi.mock('./data-consent', async (original) => {
  const real = await original<typeof import('./data-consent')>();
  return { ...real, hasDataConsent: async () => state.allowed };
});

import {
  addWork,
  deleteListenedChapter,
  deleteWork,
  journal,
  journalExport,
  journalJsonl,
  removeEdition,
  saveEdition,
  reviewProgressTarget,
  requireReviewedProgressTarget,
  ProgressTargetChanged,
} from './journal';
import { parseJournalRestore } from './journal-restore';
import {
  BOOK_SEARCH_LIMIT,
  addCatalogAudiobook,
  markAudiobookChapterListened,
  recordObservedAudiobookChapter,
  saveAudiobookBookmark,
  searchConnectedBooks,
} from './audiobook-progress';

const novel = (title: string, id = 1, year = 2026): ResolvedMedia => ({
  kind: 'novel',
  title,
  year,
  ids: { hardcover: id },
  confidence: 1,
  source: 'search',
});

function backend(
  id: string,
  search: Backend['search'],
  overrides: Partial<Pick<Backend, 'supports' | 'isConnected'>> = {},
): Backend {
  return {
    id,
    supports: overrides.supports ?? ['novel'],
    isConnected: overrides.isConnected ?? (async () => true),
    connect: async () => {},
    disconnect: async () => {},
    search,
    scrobble: async () => {},
  };
}

function audiobookJournal() {
  let data = addWork(journal(undefined), {
    title: 'Dune',
    category: 'book',
    creator: 'Frank Herbert',
    edition: '',
    status: 'planned',
    note: '',
  });
  const workId = data.works[0]!.id;
  data = saveEdition(data, { workId, label: 'Print', format: 'print' });
  data = saveEdition(data, { workId, label: 'Audio', format: 'audiobook' });
  return {
    data,
    workId,
    printId: data.editions![0]!.id,
    audioId: data.editions![1]!.id,
  };
}

beforeEach(() => {
  state.allowed = true;
});

describe('connected book catalog search', () => {
  it('searches only connected novel backends, dedupes, filters and caps results', async () => {
    const first = vi.fn<Backend['search']>(async () => [
      novel('Dune', 1, 1965),
      novel('Dune', 1, 1965),
      { ...novel('Other media', 2), kind: 'movie' },
      novel('', 3),
      novel('x'.repeat(201), 4),
    ]);
    const second = vi.fn<Backend['search']>(async () => [
      novel('Dune', 1, 1965),
      ...Array.from({ length: 12 }, (_, index) => novel('Book ' + index, 100 + index)),
    ]);
    const disconnected = vi.fn<Backend['search']>(async () => [novel('Hidden', 30)]);
    const unsupported = vi.fn<Backend['search']>(async () => [novel('Film', 31)]);
    const failing = vi.fn<Backend['search']>(async () => {
      throw new Error('offline');
    });
    const rows = await searchConnectedBooks('Dune', {
      candidates: [
        backend('one', first),
        backend('offline', failing),
        backend('two', second),
        backend('disconnected', disconnected, { isConnected: async () => false }),
        backend('film', unsupported, { supports: ['movie'] }),
      ],
      consent: async () => true,
    });
    expect(first).toHaveBeenCalledWith('Dune', 'novel');
    expect(second).toHaveBeenCalledWith('Dune', 'novel');
    expect(disconnected).not.toHaveBeenCalled();
    expect(unsupported).not.toHaveBeenCalled();
    expect(rows).toHaveLength(BOOK_SEARCH_LIMIT);
    expect(rows.filter((row) => row.title === 'Dune')).toHaveLength(1);
    expect(rows.some((row) => row.title === '')).toBe(false);
  });

  it('respects tracker consent and empty query without touching backends', async () => {
    const search = vi.fn<Backend['search']>(async () => [novel('Dune', 1)]);
    state.allowed = false;
    expect(await searchConnectedBooks('Dune', { candidates: [backend('one', search)] })).toEqual(
      [],
    );
    expect(search).not.toHaveBeenCalled();
    state.allowed = true;
    expect(await searchConnectedBooks('   ', { candidates: [backend('one', search)] })).toEqual([]);
    expect(
      await searchConnectedBooks('x'.repeat(201), { candidates: [backend('one', search)] }),
    ).toEqual([]);
    expect(search).not.toHaveBeenCalled();
    expect(
      await searchConnectedBooks('Dune', { candidates: [backend('one', search)] }),
    ).toHaveLength(1);
    expect(search).toHaveBeenCalledTimes(1);
  });
});

describe('catalog audiobook works', () => {
  it('adds a book work with an audiobook edition from a novel result', () => {
    const data = addCatalogAudiobook(
      journal(undefined),
      novel(' Dune ', 7, 1965),
      ' Dune audiobook ',
    );
    expect(data.works).toHaveLength(1);
    expect(data.works[0]).toMatchObject({ title: 'Dune', category: 'book', status: 'planned' });
    expect(data.editions).toEqual([
      expect.objectContaining({
        workId: data.works[0]!.id,
        label: 'Dune audiobook',
        format: 'audiobook',
      }),
    ]);
    expect(data.occurrences).toEqual([]);
    expect(data.readingBookmarks).toBeUndefined();
    expect(data.listenedChapters).toBeUndefined();
    const fallback = addCatalogAudiobook(journal(undefined), novel('Dune', 8, 1965));
    expect(fallback.editions![0]).toMatchObject({ label: 'Audiobook', format: 'audiobook' });
    expect(() =>
      addCatalogAudiobook(journal(undefined), { ...novel('Film', 9), kind: 'movie' }),
    ).toThrow();
    expect(() => addCatalogAudiobook(journal(undefined), novel(' ', 10))).toThrow();
    expect(() => addCatalogAudiobook(journal(undefined), novel('x'.repeat(201), 11))).toThrow();
    expect(() =>
      addCatalogAudiobook(journal(undefined), novel('Dune', 12), 'x'.repeat(201)),
    ).toThrow();
  });
});

describe('audiobook chapter progress', () => {
  it('saves a chapter bookmark and optional seconds resume position without logging sessions', () => {
    const { data, workId, printId, audioId } = audiobookJournal();
    let next = saveAudiobookBookmark(data, {
      workId,
      editionId: audioId,
      chapter: 2,
      seconds: 120,
    });
    expect(next.readingBookmarks).toHaveLength(2);
    expect(next.readingBookmarks?.find((row) => row.unit === 'chapter')).toMatchObject({
      position: 2,
    });
    expect(next.readingBookmarks?.find((row) => row.unit === 'seconds')).toMatchObject({
      position: 120,
    });
    expect(next.occurrences).toEqual([]);
    expect(next.works[0]?.status).toBe('planned');
    const chapterId = next.readingBookmarks!.find((row) => row.unit === 'chapter')!.id;
    next = saveAudiobookBookmark(next, { workId, editionId: audioId, chapter: 3 });
    expect(next.readingBookmarks).toHaveLength(2);
    expect(next.readingBookmarks?.find((row) => row.unit === 'chapter')).toMatchObject({
      id: chapterId,
      position: 3,
    });
    expect(next.readingBookmarks?.find((row) => row.unit === 'seconds')).toMatchObject({
      position: 120,
    });
    expect(() => saveAudiobookBookmark(next, { workId, editionId: printId, chapter: 1 })).toThrow();
    expect(() => saveAudiobookBookmark(next, { workId, editionId: audioId, chapter: 0 })).toThrow();
    expect(() =>
      saveAudiobookBookmark(next, { workId: 'missing', editionId: audioId, chapter: 1 }),
    ).toThrow();
  });

  it('marks user-confirmed chapters, upgrades observed evidence and cascades with edition guards', () => {
    const { data, workId, printId, audioId } = audiobookJournal();
    let next = recordObservedAudiobookChapter(data, {
      workId,
      editionId: audioId,
      chapter: 1,
      observedSeconds: 100,
      chapterSeconds: 100,
    });
    expect(next.listenedChapters).toHaveLength(1);
    const observed = next.listenedChapters![0]!;
    expect(observed).toMatchObject({
      workId,
      editionId: audioId,
      chapter: 1,
      evidence: 'observed',
    });
    expect(next.works[0]?.status).toBe('planned');
    expect(next.occurrences).toEqual([]);
    const upgraded = markAudiobookChapterListened(
      next,
      { workId, editionId: audioId, chapter: 1 },
      1234,
    );
    expect(upgraded.listenedChapters).toHaveLength(1);
    expect(upgraded.listenedChapters![0]).toMatchObject({
      id: observed.id,
      evidence: 'user-confirmed',
      updatedAt: 1234,
    });
    expect(
      markAudiobookChapterListened(upgraded, { workId, editionId: audioId, chapter: 1 }, 9999),
    ).toEqual(upgraded);
    const added = markAudiobookChapterListened(upgraded, {
      workId,
      editionId: audioId,
      chapter: 2,
    });
    expect(added.listenedChapters).toHaveLength(2);
    expect(added.listenedChapters?.find((row) => row.chapter === 2)?.evidence).toBe(
      'user-confirmed',
    );
    expect(() =>
      markAudiobookChapterListened(added, { workId, editionId: printId, chapter: 1 }),
    ).toThrow();
    expect(journalExport(added)).not.toHaveProperty('listenedChapters');
    expect(journalExport(added, true).listenedChapters).toHaveLength(2);
    expect(journalJsonl(added, true)).toContain('"type":"listened-chapter"');
    expect(journalJsonl(added)).not.toContain('listened-chapter');
    expect(
      parseJournalRestore(JSON.stringify(journalExport(added, true))).listenedChapters,
    ).toEqual(added.listenedChapters);
    expect(() => removeEdition(added, audioId)).toThrow();
    expect(() =>
      saveEdition(added, { workId, label: 'Audio', format: 'ebook' }, audioId),
    ).toThrow();
    expect(
      saveEdition(
        added,
        { workId, label: 'Audio corrected', format: 'audiobook' },
        audioId,
      ).editions?.find((row) => row.id === audioId)?.label,
    ).toBe('Audio corrected');
    expect(
      deleteListenedChapter(added, added.listenedChapters![0]!.id).listenedChapters,
    ).toHaveLength(1);
    const deleted = deleteWork(added, workId);
    expect(deleted.listenedChapters).toEqual([]);
    expect(deleted.editions).toEqual([]);
  });

  it('records observed coverage only for exact or greater listening and never downgrades confirmation', () => {
    const { data, workId, printId, audioId } = audiobookJournal();
    const partial = recordObservedAudiobookChapter(data, {
      workId,
      editionId: audioId,
      chapter: 4,
      observedSeconds: 99,
      chapterSeconds: 100,
    });
    expect(partial).toBe(data);
    expect(partial.listenedChapters).toBeUndefined();
    const exact = recordObservedAudiobookChapter(data, {
      workId,
      editionId: audioId,
      chapter: 4,
      observedSeconds: 100,
      chapterSeconds: 100,
    });
    expect(exact.listenedChapters).toHaveLength(1);
    expect(exact.listenedChapters![0]?.evidence).toBe('observed');
    const observedAgain = recordObservedAudiobookChapter(exact, {
      workId,
      editionId: audioId,
      chapter: 4,
      observedSeconds: 500,
      chapterSeconds: 100,
    });
    expect(observedAgain).toBe(exact);
    const confirmed = markAudiobookChapterListened(exact, {
      workId,
      editionId: audioId,
      chapter: 4,
    });
    const afterObserved = recordObservedAudiobookChapter(confirmed, {
      workId,
      editionId: audioId,
      chapter: 4,
      observedSeconds: 500,
      chapterSeconds: 100,
    });
    expect(afterObserved).toBe(confirmed);
    expect(afterObserved.listenedChapters![0]?.evidence).toBe('user-confirmed');
    const greater = recordObservedAudiobookChapter(data, {
      workId,
      editionId: audioId,
      chapter: 5,
      observedSeconds: 120,
      chapterSeconds: 100,
    });
    expect(greater.listenedChapters).toHaveLength(1);
    expect(greater.readingBookmarks).toBeUndefined();
    expect(() =>
      recordObservedAudiobookChapter(data, {
        workId,
        editionId: printId,
        chapter: 1,
        observedSeconds: 100,
        chapterSeconds: 100,
      }),
    ).toThrow();
    expect(() =>
      recordObservedAudiobookChapter(data, {
        workId,
        editionId: audioId,
        chapter: 1,
        observedSeconds: -1,
        chapterSeconds: 100,
      }),
    ).toThrow();
    expect(() =>
      recordObservedAudiobookChapter(data, {
        workId,
        editionId: audioId,
        chapter: 1,
        observedSeconds: 100,
        chapterSeconds: 0,
      }),
    ).toThrow();
  });
});

describe('listened chapter journal integrity', () => {
  it('rejects malformed or conflicting listened chapter records on load', () => {
    const { data, workId, audioId, printId } = audiobookJournal();
    const valid = markAudiobookChapterListened(data, { workId, editionId: audioId, chapter: 1 });
    const row = valid.listenedChapters![0]!;
    expect(journal(valid)).toEqual(valid);
    expect(() =>
      journal({ ...valid, listenedChapters: [{ ...row, editionId: printId }] }),
    ).toThrow();
    expect(() =>
      journal({ ...valid, listenedChapters: [{ ...row, editionId: crypto.randomUUID() }] }),
    ).toThrow();
    for (const chapter of [0, 100001, Number.NaN]) {
      expect(() => journal({ ...valid, listenedChapters: [{ ...row, chapter }] })).toThrow();
    }
    expect(() =>
      journal({
        ...valid,
        listenedChapters: [{ ...row, evidence: 'guessed' }],
      }),
    ).toThrow();
    expect(() =>
      journal({
        ...valid,
        listenedChapters: [{ ...row, updatedAt: -1 }],
      }),
    ).toThrow();
    expect(() =>
      journal({
        ...valid,
        listenedChapters: [row, { ...row, chapter: 2 }],
      }),
    ).toThrow();
    expect(() =>
      journal({
        ...valid,
        listenedChapters: [row, { ...row, id: crypto.randomUUID() }],
      }),
    ).toThrow();
    expect(() =>
      journal({
        ...valid,
        listenedChapters: [row, { ...row, id: crypto.randomUUID(), chapter: 2, workId: 'missing' }],
      }),
    ).toThrow();
    expect(() =>
      parseJournalRestore(
        JSON.stringify({
          ...journalExport(valid, true),
          listenedChapters: [{ ...row, chapter: 0 }],
        }),
      ),
    ).toThrow();
  });
});

describe('reviewed Journal progress target', () => {
  it('checks both work and edition inside the storage revision, not an automatically selected fallback', () => {
    const start = addCatalogAudiobook(journal(undefined), novel('Original title'));
    const work = start.works[0]!;
    const edition = start.editions![0]!;
    const review = reviewProgressTarget(start, work.id, edition.id)!;
    expect(review.edition).not.toBe(edition);
    expect(reviewProgressTarget(start, work.id, 'missing')).toBeUndefined();
    expect(() => requireReviewedProgressTarget(start, review)).not.toThrow();
    expect(() =>
      requireReviewedProgressTarget(
        { ...start, works: [{ ...work, note: 'An unrelated private note' }] },
        review,
      ),
    ).not.toThrow();
    for (const current of [
      { ...start, works: [{ ...work, creator: 'Different creator' }] },
      { ...start, editions: [{ ...edition, format: 'pdf' as const }] },
      { ...start, editions: [{ ...edition, id: 'replacement' }] },
      { ...start, editions: [] },
    ]) {
      expect(() => requireReviewedProgressTarget(current, review)).toThrow(ProgressTargetChanged);
    }
  });
});
