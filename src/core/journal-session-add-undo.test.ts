import { describe, expect, it } from 'vitest';
import {
  addOccurrence,
  addOccurrenceReversible,
  addReviewedSingleOccurrence,
  reviewSingleOccurrence,
  SessionTargetChanged,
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
  it('freezes the complete submitted payload, allowing unrelated notes and status to change', () => {
    const { data, workId } = seeded();
    const input = { ...session, workId };
    const review = reviewSingleOccurrence(data, input);
    input.date = '2026-01-03';
    input.minutes = 94;
    input.completed = true;
    const latest = {
      ...data,
      works: [{ ...data.works[0]!, note: 'New private note', status: 'active' as const }],
    };
    const saved = addReviewedSingleOccurrence(latest, review).data;
    expect(saved.occurrences[0]).toMatchObject({ ...session, workId, provenance: 'self-reported' });
    expect(saved.works).toEqual(latest.works);
  });

  it('rejects changed or missing work and a deleted or repurposed edition at the write', () => {
    const { data, workId } = seeded();
    const film = data.works[0]!;
    const work = { ...film, category: 'book' as const };
    const edition = { id: 'ed', workId, label: 'Owned ebook', format: 'ebook' as const };
    const shown = { ...data, works: [work], editions: [edition] };
    const input = { ...session, workId, editionId: edition.id };
    const review = reviewSingleOccurrence(shown, input);
    for (const latest of [
      { ...shown, works: [] },
      { ...shown, works: [{ ...work, creator: 'Different creator' }] },
      { ...shown, editions: [] },
      { ...shown, editions: [{ ...edition, format: 'pdf' as const }] },
      { ...shown, editions: [{ ...edition, label: 'Renamed edition' }] },
    ]) {
      expect(() => addReviewedSingleOccurrence(latest, review)).toThrow(SessionTargetChanged);
      expect(latest.occurrences).toHaveLength(0);
    }
    const latest = { ...shown, editions: [{ ...edition, format: 'pdf' as const }] };
    expect(
      addReviewedSingleOccurrence(latest, reviewSingleOccurrence(latest, input)).data.occurrences,
    ).toMatchObject([{ ...session, workId, editionId: edition.id }]);
  });
});
