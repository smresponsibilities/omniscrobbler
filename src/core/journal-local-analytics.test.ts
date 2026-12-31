import { expect, it } from 'vitest';
import { journalSessionTotals } from './journal-local-analytics';
import type { Journal } from './journal';

it('separates minutes from session counts and never infers time from a link or capture', () => {
  const data: Journal = {
    version: 1,
    works: [
      {
        id: 'b',
        title: 'Synthetic Book',
        category: 'book',
        creator: '',
        edition: '',
        status: 'active',
        note: '',
      },
      {
        id: 's',
        title: 'Synthetic Film',
        category: 'film',
        creator: '',
        edition: '',
        status: 'finished',
        note: '',
      },
    ],
    edges: [{ id: 'link', from: 'b', to: 's', relation: 'related-to' }],
    occurrences: [
      {
        id: '1',
        workId: 'b',
        minutes: 12,
        date: '2024-01-01',
        completed: true,
        provenance: 'self-reported',
      },
      {
        id: '1',
        workId: 'b',
        minutes: 12,
        date: '2024-01-01',
        completed: true,
        provenance: 'self-reported',
      },
      {
        id: '2',
        workId: 'b',
        minutes: 0,
        date: '2024-01-02',
        completed: false,
        provenance: 'self-reported',
      },
      {
        id: '3',
        workId: 'deleted',
        minutes: 80,
        date: '2024-01-03',
        completed: true,
        provenance: 'self-reported',
      },
    ],
  };
  expect(journalSessionTotals(data)).toEqual([
    { category: 'book', sessions: 2, minutes: 12, completedSessions: 1 },
  ]);
  expect(journalSessionTotals({ ...data, occurrences: [] })).toEqual([]);
});
