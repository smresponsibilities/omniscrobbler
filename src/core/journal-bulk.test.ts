import { describe, expect, it } from 'vitest';
import { addWork, journal, previewBulkOccurrences, addOccurrencesBulk } from './journal';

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
});
