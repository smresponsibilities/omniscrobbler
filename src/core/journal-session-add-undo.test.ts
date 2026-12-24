import { describe, expect, it } from 'vitest';
import {
  addOccurrence,
  addOccurrenceReversible,
  addWork,
  journal,
  undoOccurrenceAdd,
} from './journal';

describe('reversible manual session add', () => {
  const fields = {
    title: 'Work',
    category: 'film' as const,
    creator: '',
    edition: '',
    status: 'planned' as const,
    note: '',
  };
  const session = { date: '2026-01-02', minutes: 30, completed: false };
  function seeded() {
    const data = addWork(journal(undefined), fields);
    return { data, workId: data.works[0]!.id };
  }
  it('adds a session and undoes it', () => {
    const { data, workId } = seeded();
    const result = addOccurrenceReversible(data, { ...session, workId });
    expect(result.added).toBe(result.data.occurrences[0]!.id);
    expect(result.data.occurrences).toHaveLength(1);
    expect(undoOccurrenceAdd(result.data, result.added!)).toEqual(data);
  });
  it('removes only the chosen session and ignores unknown IDs', () => {
    const { data, workId } = seeded();
    const one = addOccurrenceReversible(data, { ...session, workId });
    const two = addOccurrenceReversible(one.data, { ...session, minutes: 45, workId });
    const undone = undoOccurrenceAdd(two.data, one.added!);
    expect(undone.occurrences).toEqual([two.data.occurrences[1]]);
    expect(undoOccurrenceAdd(undone, 'missing')).toEqual(undone);
  });
  it('still rejects invalid sessions and the 5,000-row cap', () => {
    const { data, workId } = seeded();
    expect(() =>
      addOccurrenceReversible(data, { ...session, date: '2026-02-30', workId }),
    ).toThrow();
    let full = data;
    for (let i = 0; i < 5000; i += 1) full = addOccurrence(full, { ...session, workId });
    expect(() => addOccurrenceReversible(full, { ...session, workId })).toThrow();
  });
});
