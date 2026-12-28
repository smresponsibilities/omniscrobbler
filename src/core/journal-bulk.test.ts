import { describe, expect, it } from 'vitest';
import {
  addWork,
  journal,
  previewBulkOccurrences,
  reviewBulkOccurrenceText,
  commitReviewedBulkOccurrences,
  addOccurrencesBulk,
  addOccurrencesBulkReversible,
  undoBulkOccurrences,
} from './journal';

describe('bulk manual sessions', () => {
  const fields = {
    title: 'Work',
    category: 'music' as const,
    creator: 'Artist',
    edition: 'Edition',
    status: 'planned' as const,
    note: '',
  };
  it('previews valid and invalid rows without committing', () => {
    const data = addWork(journal(undefined), fields);
    const workId = data.works[0]!.id;
    const preview = previewBulkOccurrences(data, workId, [
      { date: '2026-12-09', minutes: 15, completed: false },
      { date: 'not-a-date', minutes: 10, completed: true },
      { date: '2026-12-10', minutes: 2000, completed: false },
    ]);
    expect(preview.valid).toHaveLength(1);
    expect(preview.invalid).toHaveLength(2);
    expect(data.occurrences).toHaveLength(0);
  });
  it('commits only when all rows are valid', () => {
    const data = addWork(journal(undefined), fields);
    const workId = data.works[0]!.id;
    const next = addOccurrencesBulk(data, workId, [
      { date: '2026-12-09', minutes: 15, completed: false },
      { date: '2026-12-10', minutes: 20, completed: true },
    ]);
    expect(next.occurrences).toHaveLength(2);
    expect(() =>
      addOccurrencesBulk(data, workId, [{ date: 'bad', minutes: 5, completed: false }]),
    ).toThrow();
  });
  it('undoes a bulk commit back to the exact prior journal', () => {
    const data = addWork(journal(undefined), fields);
    const workId = data.works[0]!.id;
    const result = addOccurrencesBulkReversible(data, workId, [
      { date: '2026-12-09', minutes: 15, completed: false },
      { date: '2026-12-10', minutes: 20, completed: true },
    ]);
    expect(result.added).toHaveLength(2);
    expect(result.data.occurrences).toHaveLength(2);
    expect(undoBulkOccurrences(result.data, result.added)).toEqual(data);
    expect(undoBulkOccurrences(result.data, ['missing'])).toEqual(result.data);
    expect(() =>
      addOccurrencesBulkReversible(data, workId, [{ date: 'bad', minutes: 5, completed: false }]),
    ).toThrow();
    expect(data.occurrences).toHaveLength(0);
  });

  it('strictly parses all three fields and keeps physical line numbers across blank lines', () => {
    const data = addWork(journal(undefined), fields);
    const workId = data.works[0]!.id;
    const text =
      '\r\n2026-12-01,0,true\r\n2026-12-02,,false\n2026-12-03,15,maybe\n' +
      '2026-12-04,20,false,extra\n2026-11-31,1,1\n2026-12-05,02,0';
    const review = reviewBulkOccurrenceText(data, workId, '', text);
    expect(review.text).toBe(text);
    expect(review.valid).toEqual([
      { date: '2026-12-01', minutes: 0, completed: true },
      { date: '2026-12-05', minutes: 2, completed: false },
    ]);
    expect(review.invalid).toEqual([
      { index: 2, reason: 'Invalid minutes.' },
      { index: 3, reason: 'Completed must be true, false, 1 or 0.' },
      { index: 4, reason: 'Use exactly three fields: date, minutes, completed.' },
      { index: 5, reason: 'Invalid date.' },
    ]);
    expect(() => commitReviewedBulkOccurrences(data, review)).toThrow(/Preview valid/);
    expect(data.occurrences).toHaveLength(0);
  });

  it('authorizes the pinned work and exact edition; unrelated notes, status and work do not block it', () => {
    const original = addWork(addWork(journal(undefined), fields), {
      ...fields,
      category: 'book',
      title: 'Reviewed work',
    });
    const work = original.works[1]!;
    const edition = {
      id: 'edition-1',
      workId: work.id,
      label: 'Original',
      format: 'print' as const,
    };
    const data = { ...original, editions: [edition] };
    const review = reviewBulkOccurrenceText(data, work.id, edition.id, '2026-12-01,22,false');
    expect(() =>
      commitReviewedBulkOccurrences({ ...data, editions: [{ ...edition, format: 'pdf' }] }, review),
    ).toThrow(/reviewed work or edition changed/);
    expect(() => commitReviewedBulkOccurrences({ ...data, editions: [] }, review)).toThrow(
      /reviewed work or edition changed/,
    );
    expect(() =>
      commitReviewedBulkOccurrences(
        {
          ...data,
          works: [data.works[0]!, { ...work, title: 'New title' }],
        },
        review,
      ),
    ).toThrow(/reviewed work or edition changed/);
    const concurrent = {
      ...data,
      works: [
        { ...data.works[0]!, note: 'Other note' },
        { ...work, status: 'active' as const, note: 'Private' },
      ],
    };
    const result = commitReviewedBulkOccurrences(concurrent, review).data;
    expect(result.works).toEqual(concurrent.works);
    expect(result.occurrences).toHaveLength(1);
    expect(result.occurrences[0]).toMatchObject({
      workId: work.id,
      editionId: edition.id,
      date: '2026-12-01',
      minutes: 22,
      completed: false,
      provenance: 'self-reported',
    });
  });
});
