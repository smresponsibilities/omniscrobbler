import { describe, expect, it } from 'vitest';
import {
  addWork,
  addOccurrence,
  editWork,
  journal,
  journalExport,
  linkWorks,
  saveEdition,
} from './journal';
import { markAudiobookChapterListened } from './audiobook-progress';
import { parseJournalRestore, journalIsEmpty } from './journal-restore';
const fields = {
  title: 'Book',
  creator: 'Author',
  edition: '',
  category: 'book' as const,
  status: 'planned' as const,
  note: 'Private',
};
describe('strict local journal restore', () => {
  it('preserves identities, editions, references and optional notes', () => {
    let data = addWork(addWork(journal(undefined), fields), fields);
    const [a, b] = data.works;
    data = saveEdition(data, {
      workId: a!.id,
      label: 'Print',
      format: 'print',
      isbn: '9780140449136',
    });
    data = addOccurrence(data, {
      workId: a!.id,
      editionId: data.editions![0]!.id,
      date: '2026-12-09',
      minutes: 10,
      completed: false,
    });
    data = saveEdition(data, { workId: a!.id, label: 'Audio', format: 'audiobook' });
    data = markAudiobookChapterListened(data, {
      workId: a!.id,
      editionId: data.editions![1]!.id,
      chapter: 2,
    });
    data = linkWorks(data, a!.id, b!.id, 'related-to');
    const restored = parseJournalRestore(JSON.stringify(journalExport(data, true, true)));
    expect(restored.works).toEqual(data.works);
    expect(restored.editions).toEqual(data.editions);
    expect(restored.occurrences).toEqual(data.occurrences);
    expect(restored.edges).toEqual(data.edges);
    expect(restored.listenedChapters).toEqual(data.listenedChapters);
    expect(journalIsEmpty(restored)).toBe(false);
    expect(parseJournalRestore(JSON.stringify(journalExport(data))).works[0]!.note).toBe('');
    const corrected = editWork(restored, a!.id, {
      title: 'Corrected',
      creator: 'Author',
      edition: '',
      note: 'New',
    });
    expect(corrected.works[0]).toMatchObject({ id: a!.id, title: 'Corrected', category: 'book' });
    expect(corrected.occurrences).toEqual(data.occurrences);
  });
  it('rejects unknown fields, duplicates, bad dates and forged provenance', () => {
    const data = addWork(journal(undefined), fields);
    const exported = journalExport(data, true, true);
    const parse = (value: unknown) => parseJournalRestore(JSON.stringify(value));
    expect(() => parse({ ...exported, queue: [] })).toThrow();
    expect(() => parse({ ...exported, works: [...exported.works, ...exported.works] })).toThrow();
    const row = {
      id: crypto.randomUUID(),
      workId: data.works[0]!.id,
      date: '2026-02-30',
      minutes: 1,
      completed: false,
      provenance: 'self-reported',
    };
    expect(() => parse({ ...exported, occurrences: [row] })).toThrow();
    expect(() =>
      parse({ ...exported, occurrences: [{ ...row, date: '2026-02-01', provenance: 'verified' }] }),
    ).toThrow();
    expect(() =>
      parse({
        ...exported,
        edges: [
          { id: crypto.randomUUID(), from: row.workId, to: crypto.randomUUID(), relation: 'cites' },
        ],
      }),
    ).toThrow();
  });
});
