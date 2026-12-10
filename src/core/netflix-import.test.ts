import { describe, expect, it } from 'vitest';
import { mergeNetflixActivity, parseNetflixActivity } from './netflix-import';

describe('Netflix viewing activity', () => {
  it('handles BOM, escaped quotes, comma titles and explicit date order', () => {
    const csv = '\uFEFFTitle,Date\r\n"Movie, ""part two""",02/03/2026\r\n';
    expect(parseNetflixActivity(csv, 'dmy')).toEqual({
      rows: [{ title: 'Movie, "part two"', date: '2026-03-02', ordinal: 1 }],
      invalid: 0,
    });
    expect(parseNetflixActivity(csv, 'mdy').rows[0]?.date).toBe('2026-02-03');
  });

  it('preserves multiple views on one date but repeated import is idempotent', () => {
    const { rows } = parseNetflixActivity('Title,Date\nFilm,2026-01-01\nFilm,2026-01-01', 'mdy');
    expect(rows.map((row) => row.ordinal)).toEqual([1, 2]);
    expect(mergeNetflixActivity([], rows).added).toBe(2);
    expect(mergeNetflixActivity(rows, rows).added).toBe(0);
  });

  it('rejects invalid dates and unexpected columns, without inventing completion', () => {
    expect(parseNetflixActivity('Title,Date\nFilm,02/30/2026', 'mdy')).toEqual({
      rows: [],
      invalid: 1,
    });
    expect(() => parseNetflixActivity('Title,Date,Profile\nA,2026-01-01,B', 'mdy')).toThrow();
    expect(() => parseNetflixActivity('Title,Date\n"unclosed', 'mdy')).toThrow();
  });
});
