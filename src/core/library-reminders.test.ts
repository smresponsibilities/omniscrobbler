import { describe, expect, it } from 'vitest';
import { dueReminders, localDate } from './library-reminders';
import type { PersonalEntry } from './library';

describe('library reminder days', () => {
  const entry: PersonalEntry = {
    key: 'id',
    title: 'Private title',
    favourite: false,
    note: '',
    reminder: '2026-12-09',
  };
  it('matches only the user-chosen day, not blank, past or future days', () => {
    expect(
      dueReminders(
        [
          entry,
          { ...entry, reminder: '' },
          { ...entry, reminder: '2026-12-08' },
          { ...entry, reminder: '2026-12-10' },
        ],
        '2026-12-09',
      ),
    ).toBe(1);
  });
  it('uses the local calendar rather than UTC midnight', () => {
    expect(localDate(new Date(2026, 11, 9, 0, 1).getTime())).toBe('2026-12-09');
    expect(localDate(new Date(2027, 0, 1, 23, 59).getTime())).toBe('2027-01-01');
  });
});
