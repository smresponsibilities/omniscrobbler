import { describe, expect, it } from 'vitest';
import {
  addWork,
  journal,
  saveEdition,
  removeListenedChapter,
  restoreListenedChapter,
  listenedChapterSnapshot,
  ListenedChapterReviewChanged,
} from './journal';
import { markAudiobookChapterListened } from './audiobook-progress';

describe('reversible listened chapter removal', () => {
  const fields = {
    title: 'Audio',
    category: 'book' as const,
    creator: 'Author',
    edition: 'Audio',
    status: 'active' as const,
    note: '',
  };
  function seeded() {
    let data = addWork(journal(undefined), fields);
    const workId = data.works[0]!.id;
    data = saveEdition(data, { workId, label: 'Audio', format: 'audiobook' });
    const editionId = data.editions![0]!.id;
    data = markAudiobookChapterListened(data, { workId, editionId, chapter: 1 });
    data = markAudiobookChapterListened(data, { workId, editionId, chapter: 2 });
    data = markAudiobookChapterListened(data, { workId, editionId, chapter: 3 });
    return data;
  }
  it('removes a listened chapter and restores it at the same position', () => {
    const data = seeded();
    const target = data.listenedChapters![1]!;
    const result = removeListenedChapter(data, target.id);
    expect(result.removed).toEqual({ chapter: target, index: 1 });
    expect(result.data.listenedChapters).toHaveLength(2);
    expect(restoreListenedChapter(result.data, result.removed!)).toEqual(data);
  });
  it('returns no removed chapter for an unknown id', () => {
    const data = seeded();
    const result = removeListenedChapter(data, 'missing');
    expect(result.removed).toBeUndefined();
    expect(result.data).toEqual(data);
  });
  it('rejects restoring a duplicate or conflicting chapter', () => {
    const data = seeded();
    const target = data.listenedChapters![0]!;
    const result = removeListenedChapter(data, target.id);
    const restored = restoreListenedChapter(result.data, result.removed!);
    expect(() => restoreListenedChapter(restored, result.removed!)).toThrow();
    const existing = result.data.listenedChapters![0]!;
    const duplicate = {
      ...result.removed!,
      chapter: { ...existing, id: 'other' },
    };
    expect(() => restoreListenedChapter(result.data, duplicate)).toThrow();
  });
  it('rejects a queued removal after newer evidence, timestamp, or deletion of the same record', () => {
    const data = seeded();
    const target = data.listenedChapters![0]!;
    const reviewed = listenedChapterSnapshot({ ...target, evidence: 'observed' });
    const newer = {
      ...data,
      listenedChapters: [
        { ...target, updatedAt: target.updatedAt + 1 },
        ...data.listenedChapters!.slice(1),
      ],
    };
    expect(() => removeListenedChapter(newer, target.id, reviewed)).toThrow(
      ListenedChapterReviewChanged,
    );
    expect(() => removeListenedChapter(newer, target.id, target)).toThrow(
      ListenedChapterReviewChanged,
    );
    expect(() =>
      removeListenedChapter(
        { ...newer, listenedChapters: newer.listenedChapters.slice(1) },
        target.id,
        target,
      ),
    ).toThrow(ListenedChapterReviewChanged);
    const fresh = removeListenedChapter(newer, target.id, newer.listenedChapters[0]!);
    expect(fresh.removed?.chapter).not.toBe(newer.listenedChapters[0]);
    expect(restoreListenedChapter(fresh.data, fresh.removed!)).toEqual(newer);
  });
});
