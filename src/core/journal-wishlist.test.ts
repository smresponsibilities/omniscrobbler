import { describe, expect, it } from 'vitest';
import { addWork, journal, journalExport } from './journal';
import { parseJournalRestore } from './journal-restore';

describe('wishlist status', () => {
  const fields = {
    title: 'Wanted',
    category: 'book' as const,
    creator: 'Author',
    edition: 'First',
    status: 'wishlist' as const,
    note: '',
  };
  it('accepts a wishlist work and keeps its stable ID through export and restore', () => {
    const data = addWork(journal(undefined), fields);
    expect(data.works[0]?.status).toBe('wishlist');
    const exported = JSON.stringify(journalExport(data));
    const restored = parseJournalRestore(exported);
    expect(restored.works[0]).toMatchObject({ id: data.works[0]!.id, status: 'wishlist' });
  });
  it('rejects an unknown status', () => {
    expect(() =>
      addWork(journal(undefined), { ...fields, status: 'unknown' as typeof fields.status }),
    ).toThrow();
  });
});
