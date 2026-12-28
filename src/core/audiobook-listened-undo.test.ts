import { describe, expect, it } from 'vitest';
import { addWork, deleteListenedChapter, journal, saveEdition } from './journal';
import {
  markAudiobookChapterListened,
  markAudiobookChapterListenedReversible,
  recordObservedAudiobookChapter,
  undoAudiobookListened,
} from './audiobook-progress';

function seeded() {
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
  return { data, workId, printId: data.editions![0]!.id, audioId: data.editions![1]!.id };
}

describe('undo marking an audiobook chapter listened', () => {
  it('marks a new chapter and undo removes only that chapter', () => {
    const { data, workId, audioId } = seeded();
    const before = markAudiobookChapterListened(data, { workId, editionId: audioId, chapter: 1 });
    const result = markAudiobookChapterListenedReversible(
      before,
      { workId, editionId: audioId, chapter: 2 },
      1234,
    );
    expect(result.change).toEqual({
      workId,
      editionId: audioId,
      chapter: 2,
      written: result.data.listenedChapters!.find((r) => r.chapter === 2),
    });
    expect(result.data.listenedChapters).toHaveLength(2);
    expect(undoAudiobookListened(result.data, result.change)).toEqual(before);
  });

  it('upgrades observed evidence and undo restores it at the same position', () => {
    const { data, workId, audioId } = seeded();
    let observed = recordObservedAudiobookChapter(data, {
      workId,
      editionId: audioId,
      chapter: 1,
      observedSeconds: 100,
      chapterSeconds: 100,
    });
    observed = markAudiobookChapterListened(observed, { workId, editionId: audioId, chapter: 2 });
    const target = observed.listenedChapters![0]!;
    const result = markAudiobookChapterListenedReversible(
      observed,
      { workId, editionId: audioId, chapter: 1 },
      9999,
    );
    expect(result.change).toEqual({
      workId,
      editionId: audioId,
      chapter: 1,
      written: result.data.listenedChapters!.find((r) => r.chapter === 1),
      previous: { chapter: target, index: 0 },
    });
    expect(result.data.listenedChapters!.find((row) => row.chapter === 1)).toMatchObject({
      id: target.id,
      evidence: 'user-confirmed',
      updatedAt: 9999,
    });
    expect(undoAudiobookListened(result.data, result.change)).toEqual(observed);
  });

  it('returns no change when the chapter is already user-confirmed', () => {
    const { data, workId, audioId } = seeded();
    const confirmed = markAudiobookChapterListened(data, {
      workId,
      editionId: audioId,
      chapter: 1,
    });
    const result = markAudiobookChapterListenedReversible(
      confirmed,
      { workId, editionId: audioId, chapter: 1 },
      9999,
    );
    expect(result.change).toBeUndefined();
    expect(result.data).toEqual(confirmed);
    expect(undoAudiobookListened(result.data, result.change)).toEqual(confirmed);
  });

  it('ignores unknown undo of a new chapter and rejects undo of a missing upgraded row', () => {
    const { data, workId, audioId } = seeded();
    const added = markAudiobookChapterListenedReversible(data, {
      workId,
      editionId: audioId,
      chapter: 3,
    });
    const undone = undoAudiobookListened(added.data, added.change);
    expect(undoAudiobookListened(undone, added.change)).toEqual(undone);
    const observed = recordObservedAudiobookChapter(data, {
      workId,
      editionId: audioId,
      chapter: 1,
      observedSeconds: 100,
      chapterSeconds: 100,
    });
    const upgraded = markAudiobookChapterListenedReversible(observed, {
      workId,
      editionId: audioId,
      chapter: 1,
    });
    expect(() => undoAudiobookListened(data, upgraded.change)).toThrow();
  });

  it('does not remove a different row at the same chapter or undo newer evidence', () => {
    const { data, workId, audioId } = seeded();
    const input = { workId, editionId: audioId, chapter: 7 };
    const added = markAudiobookChapterListenedReversible(data, input, 1000);
    const first = added.data.listenedChapters![0]!;
    const replacement = markAudiobookChapterListened(
      deleteListenedChapter(added.data, first.id),
      input,
      1200,
    );
    expect(replacement.listenedChapters![0]!.id).not.toBe(first.id);
    expect(() => undoAudiobookListened(replacement, added.change)).toThrow(/Nothing was undone/);
    expect(() =>
      undoAudiobookListened(
        { ...added.data, listenedChapters: [{ ...first, updatedAt: 1001 }] },
        added.change,
      ),
    ).toThrow(/Nothing was undone/);
    expect(undoAudiobookListened(added.data, added.change).listenedChapters).toEqual([]);
  });

  it('still rejects invalid chapter input', () => {
    const { data, workId, printId, audioId } = seeded();
    expect(() =>
      markAudiobookChapterListenedReversible(data, { workId, editionId: printId, chapter: 1 }),
    ).toThrow();
    expect(() =>
      markAudiobookChapterListenedReversible(data, { workId, editionId: audioId, chapter: 0 }),
    ).toThrow();
    expect(() =>
      markAudiobookChapterListenedReversible(data, {
        workId: 'missing',
        editionId: audioId,
        chapter: 1,
      }),
    ).toThrow();
  });
});
