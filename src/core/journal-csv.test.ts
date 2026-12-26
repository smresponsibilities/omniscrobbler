import { describe, expect, it } from 'vitest';
import {
  addOccurrence,
  addWork,
  journal,
  journalCsv,
  linkLibraryWork,
  linkWorks,
  saveEdition,
  saveReadingBookmark,
} from './journal';

function sample() {
  const base = addWork(journal(undefined), {
    title: '=SUM(A1)',
    creator: 'A, "B"',
    category: 'book',
    edition: '',
    note: 'private note',
    status: 'active',
  });
  const workId = base.works[0]!.id;
  const withEdition = saveEdition(base, { workId, label: 'Print', format: 'print' });
  const editionId = withEdition.editions![0]!.id;
  const withLink = linkLibraryWork(withEdition, {
    key: JSON.stringify(['provider', 'novel', [['hardcover', '7']]]),
    kind: 'novel',
    workId,
    editionId,
  });
  const withBookmark = saveReadingBookmark(withLink, {
    workId,
    editionId,
    unit: 'page',
    position: 12,
    total: 200,
  });
  const withOccurrence = addOccurrence(withBookmark, {
    workId,
    editionId,
    date: '2026-12-24',
    minutes: 30,
    completed: true,
  });
  return addWork(withOccurrence, {
    title: 'Sequel',
    creator: '',
    category: 'book',
    edition: '',
    note: '',
    status: 'planned',
  });
}

describe('selective journal CSV export', () => {
  it('writes a guarded CSV header and identity rows without activity by default', () => {
    const data = addWork(journal(undefined), {
      title: '=SUM(A1)',
      creator: 'A, "B"',
      category: 'book',
      edition: '',
      note: 'private note',
      status: 'active',
    });
    const csv = journalCsv(data);
    const lines = csv.split('\r\n');
    expect(lines[0]).toMatch(/^record_type,id,work_id,/);
    expect(lines[0]).toContain('note');
    expect(csv.endsWith('\r\n')).toBe(true);
    expect(csv).toContain("'=SUM(A1)");
    expect(csv).toContain('"A, ""B"""');
    expect(csv).not.toContain('private note');
    expect(csv).not.toContain('reading-bookmark');
    expect(journalCsv(data, false, true)).toContain('private note');
  });

  it('writes activity, relationship and identity-link rows only when requested', () => {
    const data = sample();
    const base = journalCsv(data);
    expect(base).not.toContain('library-link');
    expect(base).not.toContain('occurrence');
    expect(base).not.toContain('relationship');
    const linked = linkWorks(data, data.works[0]!.id, data.works[1]!.id, 'related-to');
    const csv = journalCsv(linked, true);
    const rows = csv.trimEnd().split('\r\n');
    expect(rows[0]).toContain('record_type');
    expect(rows.filter((row) => row.startsWith('work,'))).toHaveLength(2);
    expect(rows.filter((row) => row.startsWith('edition,'))).toHaveLength(1);
    expect(rows.filter((row) => row.startsWith('relationship,'))).toHaveLength(1);
    expect(rows.filter((row) => row.startsWith('library-link,'))).toHaveLength(1);
    expect(rows.filter((row) => row.startsWith('reading-bookmark,'))).toHaveLength(1);
    expect(rows.filter((row) => row.startsWith('occurrence,'))).toHaveLength(1);
    const occurrence = rows.find((row) => row.startsWith('occurrence,'))!;
    expect(occurrence).toContain('2026-12-24');
    expect(occurrence).toContain('30');
  });

  it('escapes formula-looking cells in exported fields', () => {
    const data = addWork(journal(undefined), {
      title: 'Normal',
      creator: '+cmd',
      category: 'book',
      edition: '',
      note: '',
      status: 'active',
    });
    expect(journalCsv(data)).toContain("'+cmd");
  });
});
