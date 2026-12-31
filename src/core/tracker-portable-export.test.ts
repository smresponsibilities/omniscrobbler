import { DOMParser } from 'linkedom';
import { expect, it, vi } from 'vitest';
import type { ScrobbleEvent } from '../types';
import type { Category, Journal, Work } from './journal';
import { csvRows } from './netflix-import';
import { parseMalExport } from './tracker-import';
import { exportGoodreads, exportMalProgress } from './tracker-portable-export';

function item(
  kind: 'anime' | 'manga',
  id: number,
  unit: number,
  options: Partial<ScrobbleEvent> = {},
) {
  const createdAt = 1_700_000_000_000 + unit;
  return {
    id: 'private-' + unit,
    state: {
      kind,
      url: 'https://private.invalid/watch',
      connectorId: 'fixture',
      rawTitle: 'private',
      capturedAt: createdAt,
      progress: 1,
      paused: false,
      ...(kind === 'anime' ? { episode: unit } : { chapter: unit }),
    },
    resolved: { kind, ids: { mal: id }, title: '星 & <月>', source: 'user', confidence: 1 },
    status: 'pending',
    delivered: {},
    attempts: 0,
    createdAt,
    ...options,
  } satisfies ScrobbleEvent;
}
it('round-trips the supported XML subset through the local import parser without inferring progress', () => {
  vi.stubGlobal('DOMParser', DOMParser);
  try {
    const manga = item('manga', 1, 1);
    const events = [
      item('anime', 8, 2),
      item('anime', 8, 1),
      item('anime', 8, 4),
      item('anime', 8, 3, { startedOnly: true }),
      item('anime', 10, 2),
      manga,
    ];
    const anime = exportMalProgress(events, 'anime');
    expect(anime.total).toBe(1);
    expect(anime.skipped).toBe(1);
    expect(anime.content).not.toMatch(/private|<!DOCTYPE/);
    expect(parseMalExport(anime.content)).toEqual([
      {
        provider: 'mal',
        providerId: 8,
        kind: 'anime',
        status: 'active',
        title: '星 & <月>',
        progress: 2,
        total: 0,
      },
    ]);
    expect(parseMalExport(exportMalProgress(events, 'manga').content)[0]).toMatchObject({
      providerId: 1,
      title: '星 & <月>',
      progress: 1,
      kind: 'manga',
      status: 'active',
    });
    expect(exportMalProgress([...events].reverse(), 'anime')).toEqual(anime);
  } finally {
    vi.unstubAllGlobals();
  }
});
it('excludes unreviewed identity, invalid MAL ID, stale/cancelled capture and season relative units', () => {
  const row = item('anime', 4, 1);
  const wrong = item('anime', 8, 1);
  expect(
    exportMalProgress(
      [
        { ...row, resolved: { ...row.resolved!, source: 'alias' } },
        { ...wrong, resolved: { ...wrong.resolved!, ids: { mal: '0x10' } } },
        { ...row, lastError: 'Cancelled by user' },
        { ...row, state: { ...row.state, season: 2 } },
        { ...row, status: 'needs-confirmation' },
      ],
      'anime',
    ).total,
  ).toBe(0);
});
const work = (id: string, category: Category, title: string): Work => ({
  id,
  category,
  title,
  creator: '=draft',
  edition: 'private',
  status: 'finished',
  note: 'not exported',
});
it('exports valid unique ISBNs and only the matching edition date; excludes formulas and ambiguity', () => {
  const j: Journal = {
    version: 1,
    works: [
      work('1', 'book', '雨, "Rain"'),
      work('2', 'book', 'Missing'),
      work('3', 'book', 'Duplicate'),
      work('4', 'book', 'Duplicate too'),
      work('5', 'film', 'Other'),
    ],
    occurrences: [
      {
        id: 'o1',
        workId: '1',
        editionId: 'e1',
        date: '2024-02-29',
        minutes: 30,
        completed: true,
        provenance: 'self-reported',
      },
      {
        id: 'o2',
        workId: '1',
        date: '2024-03-30',
        minutes: 30,
        completed: true,
        provenance: 'self-reported',
      },
      {
        id: 'o3',
        workId: '1',
        editionId: 'e1',
        date: '2024-10-11',
        minutes: 30,
        completed: false,
        provenance: 'self-reported',
      },
    ],
    edges: [],
    editions: [
      { id: 'e1', workId: '1', label: 'print', format: 'print', isbn: '0-306-40615-2' },
      { id: 'e3', workId: '3', label: 'print', format: 'print', isbn: '9780140328721' },
      { id: 'e4', workId: '4', label: 'print', format: 'print', isbn: '9780140328721' },
    ],
  };
  const result = exportGoodreads(j);
  expect(result.total).toBe(1);
  expect(result.skipped).toBe(3);
  expect(csvRows(result.content, 5)).toEqual([
    ['Title', 'Author', 'ISBN13', 'Exclusive Shelf', 'Date Read'],
    ['雨, "Rain"', "'=draft", '9780306406157', 'read', '2024/02/29'],
  ]);
  expect(result.content).not.toMatch(/private|not exported/);
});
