import { describe, expect, it } from 'vitest';
import {
  addWork,
  addOccurrence,
  deleteWork,
  journal,
  journalExport,
  journalJsonl,
  linkWorks,
} from './journal';
describe('private manual journal', () => {
  const fields = {
    title: 'Same title',
    category: 'music' as const,
    creator: 'Artist',
    edition: 'Edition',
    status: 'planned' as const,
    note: 'private note',
  };
  it('keeps separate work identities, cascades deletion and rejects self-links', () => {
    let data = addWork(addWork(journal(undefined), fields), fields);
    const [a, b] = data.works;
    expect(a!.id).not.toBe(b!.id);
    expect(() => linkWorks(data, a!.id, a!.id, 'related-to')).toThrow();
    data = linkWorks(data, a!.id, b!.id, 'related-to');
    data = addOccurrence(data, {
      workId: a!.id,
      date: '2026-12-09',
      minutes: 15,
      completed: false,
    });
    expect(deleteWork(data, a!.id)).toMatchObject({ edges: [], occurrences: [], works: [b] });
  });
  it('excludes notes and dates by default, and labels manual evidence in explicit export', () => {
    let data = addWork(journal(undefined), fields);
    data = addOccurrence(data, {
      workId: data.works[0]!.id,
      date: '2026-12-09',
      minutes: 15,
      completed: true,
    });
    expect(JSON.stringify(journalExport(data))).not.toContain('private note');
    expect(journalJsonl(data)).not.toContain('2026-12-09');
    expect(journalJsonl(data, true, true)).toContain('self-reported');
    expect(journalJsonl(data, true, true)).toContain('private note');
  });
});
