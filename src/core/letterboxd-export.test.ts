import { describe, expect, it } from 'vitest';
import { csvRows } from './netflix-import';
import {
  LETTERBOXD_HEADER,
  LETTERBOXD_FILE_LIMIT_BYTES,
  letterboxdFiles,
  letterboxdHistory,
} from './letterboxd-export';
import type { ScrobbleEvent } from '../types';

describe('Letterboxd film files', () => {
  const row = {
    title: 'Dr. "Páříž", 東京\n東京',
    year: 2001,
    watchedDate: '2024-02-29',
    rating10: 9,
    rewatch: true,
    tags: ['rewatch', '雨'],
    review: '<b>Lovely & quiet.</b>',
  };
  it('roundtrips all seven supported fields as UTF-8 RFC CSV and treats Review as plain text', () => {
    const [file] = letterboxdFiles([row]);
    expect(csvRows(file!.content, 7)).toEqual([
      ['Title', 'Year', 'WatchedDate', 'Rating10', 'Rewatch', 'Tags', 'Review'],
      [
        row.title,
        '2001',
        '2024-02-29',
        '9',
        'true',
        'rewatch,雨',
        '&lt;b&gt;Lovely &amp; quiet.&lt;/b&gt;',
      ],
    ]);
  });
  it('counts UTF-8 bytes, repeats headers, never splits records, and rejects exactly at cap', () => {
    const one = letterboxdFiles([row])[0]!;
    expect(one.byteLength).toBe(new TextEncoder().encode(one.content).length);
    expect(one.byteLength).toBeGreaterThan(one.content.length);
    expect(() => letterboxdFiles([row], one.byteLength)).toThrow(/fit/);
    const three = letterboxdFiles([row, row, row], one.byteLength + 1);
    expect(three.map(({ filename }) => filename)).toEqual([
      'letterboxd-001.csv',
      'letterboxd-002.csv',
      'letterboxd-003.csv',
    ]);
    expect(
      three.every(
        (f) => f.content.startsWith(LETTERBOXD_HEADER) && f.byteLength === one.byteLength,
      ),
    ).toBe(true);
    expect(letterboxdFiles([row, row, row], one.byteLength + 1)).toEqual(three);
    const realLimit = letterboxdFiles(
      Array.from({ length: 1000 }, (_, i) => ({ title: '日本語'.repeat(165) + i })),
    );
    expect(realLimit.length).toBe(2);
    expect(realLimit.every((f) => f.byteLength < LETTERBOXD_FILE_LIMIT_BYTES)).toBe(true);
    expect(
      realLimit.flatMap((f) => csvRows(f.content, 7).slice(1)).map((r) => r[0]?.slice(495)),
    ).toEqual(Array.from({ length: 1000 }, (_, i) => String(i)));
  });
  it.each(['=1+1', ' \u200b＋1', '\t@SUM(A1)', '-2', '\rHELLO'])(
    'neutralizes formula-like text %j',
    (value) => {
      const file = letterboxdFiles([
        { ...row, title: value, tags: [value.replace(/[\r\n]/g, '')], review: value },
      ])[0]!;
      const cells = csvRows(file.content, 7)[1]!;
      expect(cells[0]).toBe("'" + value);
      expect(cells[6]).toBe("'" + value);
      if (!/[\r\n]/.test(value)) expect(cells[5]?.startsWith("'")).toBe(true);
    },
  );
  it.each([
    { watchedDate: '2025-02-29' },
    { watchedDate: '2024-02-29T00:00:00Z' },
    { rating10: 5.5 },
    { rating10: 11 },
    { tags: ['not,one'] },
    { title: 'bad\0text' },
  ])('rejects invalid input atomically: %j', (invalid) => {
    expect(() => letterboxdFiles([row, { ...row, ...invalid }])).toThrow();
  });
  it('excludes starts, cancellations, nonfilms and live streams without persisting provider fields', () => {
    const film = {
      id: 'not-exported',
      state: { kind: 'movie', rawTitle: 'A film', url: 'https://private.invalid/' },
      createdAt: Date.UTC(2024, 0, 1, 1, 30),
      delivered: { private: 'ok' },
    } as unknown as ScrobbleEvent;
    const entries = letterboxdHistory(
      [
        film,
        { ...film, manualDate: '2024-01-02' },
        { ...film, startedOnly: true },
        { ...film, lastError: 'Cancelled by user' },
        { ...film, state: { ...film.state, kind: 'show' } },
        { ...film, state: { ...film.state, live: true } },
      ],
      'America/Los_Angeles',
    );
    expect(entries).toEqual([
      { title: 'A film', year: undefined, watchedDate: '2023-12-31' },
      { title: 'A film', year: undefined, watchedDate: '2024-01-02' },
    ]);
  });
});
