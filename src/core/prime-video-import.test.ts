import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { store } = vi.hoisted(() => ({ store: new Map<string, unknown>() }));

vi.mock('wxt/browser', async () => ({
  browser: { storage: (await import('../test/fake-storage')).fakeStorage(store) },
}));

import {
  clearPrimeVideoActivity,
  importPrimeVideoActivity,
  reviewPrimeVideoActivity,
  mergePrimeVideoActivity,
  parsePrimeVideoActivity,
  primeVideoActivityKey,
  type PrimeViewingActivity,
} from './prime-video-import';
import { IMPORT_SOURCES, planRetention } from './import-retention';

const columns = [
  'Date Watched',
  'Type',
  'Title',
  'Episode Title',
  'Global Title Identifier',
  'Episode Global Title Identifier',
  'Path',
  'Episode Path',
  'Image URL',
];
const line = (cells: readonly string[]) =>
  cells.map((cell) => '"' + cell.replaceAll('"', '""') + '"').join(',');
const header = line(columns);
const csvFile = (rows: readonly (readonly string[])[], headerLine = header) =>
  [headerLine, ...rows.map(line)].join('\n');

beforeEach(() => {
  store.clear();
  vi.stubGlobal('navigator', {
    locks: { request: (_name: string, run: () => Promise<void>) => run() },
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('Prime Video watch-history CSV', () => {
  it('parses the nine documented columns, escaped quotes, BOM and UTC timestamps', () => {
    const csv =
      '\uFEFF' +
      csvFile([
        [
          '2025-09-28 02:00:24.173',
          'Series',
          'The Terminal List: Dark Wolf - Season 1',
          'Episode 1: "INHERENT RESOLVE"',
          'gti-series',
          'gti-episode',
          '/region/na/detail/series',
          '/region/na/detail/episode',
          'https://images.invalid/series.jpg',
        ],
        [
          '2025-09-29 03:00:00.000',
          'Movie',
          'Film, "Part Two"',
          '',
          'gti-movie',
          '',
          '/region/na/detail/movie',
          '',
          'https://images.invalid/movie.jpg',
        ],
      ]).replaceAll('\n', '\r\n');
    expect(parsePrimeVideoActivity(csv)).toEqual({
      rows: [
        {
          time: '2025-09-29T03:00:00.000Z',
          type: 'movie',
          title: 'Film, "Part Two"',
          titleId: 'gti-movie',
          ordinal: 1,
        },
        {
          time: '2025-09-28T02:00:24.173Z',
          type: 'series',
          title: 'The Terminal List: Dark Wolf - Season 1',
          episodeTitle: 'Episode 1: "INHERENT RESOLVE"',
          titleId: 'gti-series',
          episodeId: 'gti-episode',
          ordinal: 1,
        },
      ],
      invalid: 0,
    });
    expect(
      parsePrimeVideoActivity(
        csvFile([
          [
            '1759024824173',
            'Movie',
            'Timestamp Film',
            '',
            'gti-timestamp',
            '',
            '/region/na/detail/timestamp',
            '',
            'https://images.invalid/timestamp.jpg',
          ],
        ]),
      ).rows[0],
    ).toMatchObject({
      time: '2025-09-28T02:00:24.173Z',
      type: 'movie',
      title: 'Timestamp Film',
    });
  });

  it('keeps separate repeat viewing and makes repeated import idempotent', () => {
    const parsed = parsePrimeVideoActivity(
      csvFile([
        ['2026-01-01 10:00:00.000', 'Movie', 'Repeat Film', '', 'gti-repeat', '', '', '', ''],
        ['2026-01-02 10:00:00.000', 'Movie', 'Repeat Film', '', 'gti-repeat', '', '', '', ''],
        ['2026-01-01 10:00:00.000', 'Movie', 'Repeat Film', '', 'gti-repeat', '', '', '', ''],
      ]),
    );
    expect(parsed.invalid).toBe(0);
    expect(parsed.rows).toHaveLength(3);
    expect(
      parsed.rows
        .filter((row) => row.time === '2026-01-01T10:00:00.000Z')
        .map((row) => row.ordinal),
    ).toEqual([1, 2]);
    expect(new Set(parsed.rows.map(primeVideoActivityKey)).size).toBe(3);
    expect(mergePrimeVideoActivity([], parsed.rows).added).toBe(3);
    expect(mergePrimeVideoActivity(parsed.rows, parsed.rows).added).toBe(0);
    const later = parsePrimeVideoActivity(
      csvFile([
        ['2026-01-03 10:00:00.000', 'Movie', 'Repeat Film', '', 'gti-repeat', '', '', '', ''],
      ]),
    ).rows;
    expect(mergePrimeVideoActivity(parsed.rows, later).added).toBe(1);
  });

  it('rejects unknown columns and counts malformed rows without inventing entries', () => {
    expect(
      parsePrimeVideoActivity(
        csvFile([
          ['2026-01-01 10:00:00.000', 'Movie', '', '', '', '', '', '', ''],
          ['2026-02-30 10:00:00.000', 'Movie', 'Bad Date', '', '', '', '', '', ''],
          ['2026-01-01 10:00:00.000', 'Clip', 'Bad Type', '', '', '', '', '', ''],
          ['2026-01-01 10:00:00.000', 'Movie', 'Short Row'],
        ]),
      ),
    ).toEqual({ rows: [], invalid: 4 });
    expect(() =>
      parsePrimeVideoActivity(csvFile([], line([...columns.slice(0, 8), 'Profile']))),
    ).toThrow();
    expect(() =>
      parsePrimeVideoActivity(
        csvFile(
          [['2026-01-01 10:00:00.000', 'Movie', 'Film', '', 'gti', '', '', '', '', 'Profile']],
          line([...columns, 'Profile']),
        ),
      ),
    ).toThrow();
    expect(() => parsePrimeVideoActivity(header + '\n"unclosed')).toThrow();
  });
});

describe('local Prime Video activity storage', () => {
  it('imports without touching verified history or the delivery queue', async () => {
    const row: PrimeViewingActivity = {
      time: '2026-01-01T10:00:00.000Z',
      type: 'movie',
      title: 'Local Film',
      titleId: 'gti-local',
      ordinal: 1,
    };
    store.set('history', [{ id: 'history-row' }]);
    store.set('queue', [{ id: 'queue-job' }]);
    expect(await importPrimeVideoActivity([row], await reviewPrimeVideoActivity())).toBe(1);
    expect((await reviewPrimeVideoActivity()).rows).toEqual([row]);
    expect(store.get('history')).toEqual([{ id: 'history-row' }]);
    expect(store.get('queue')).toEqual([{ id: 'queue-job' }]);
    expect(await importPrimeVideoActivity([row], await reviewPrimeVideoActivity())).toBe(0);
    await expect(
      importPrimeVideoActivity(
        [{ ...row, time: '2026-02-30T10:00:00.000Z' }],
        await reviewPrimeVideoActivity(),
      ),
    ).rejects.toThrow(/Prime Video/);
    expect((await reviewPrimeVideoActivity()).rows).toEqual([row]);
    await clearPrimeVideoActivity(await reviewPrimeVideoActivity());
    expect((await reviewPrimeVideoActivity()).rows).toEqual([]);
    expect(store.get('history')).toEqual([{ id: 'history-row' }]);
    expect(store.get('queue')).toEqual([{ id: 'queue-job' }]);
  });

  it('uses UTC timestamps for local imported-history retention', () => {
    expect(IMPORT_SOURCES.find((entry) => entry.key === 'imports:prime-video')).toEqual({
      key: 'imports:prime-video',
      label: 'Prime Video viewing activity',
      field: 'time',
    });
    const old = { time: '2026-01-01T10:00:00.123Z' };
    const recent = { time: '2026-02-01T10:00:00.123Z' };
    expect(planRetention('imports:prime-video', [old, recent], '2026-02-01')).toEqual({
      kept: [recent],
      removed: 1,
      unknownDates: 0,
    });
  });
});
