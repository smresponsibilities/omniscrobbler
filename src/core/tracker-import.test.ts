import { DOMParser } from 'linkedom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { addWork, journal } from './journal';
import {
  applyTrackerImport,
  parseMalExport,
  previewTrackerImport,
  rollbackTrackerImport,
} from './tracker-import';

const exportXml = (anime: string, manga = '') =>
  '<?xml version="1.0" encoding="UTF-8"?><myanimelist><myinfo></myinfo>' +
  `<anime>${anime}</anime><manga>${manga}</manga></myanimelist>`;

const entry = (fields: Record<string, string>) =>
  '<entry>' +
  Object.entries(fields)
    .map(([key, value]) => `<${key}><![CDATA[${value}]]></${key}>`)
    .join('') +
  '</entry>';

const anime = (overrides: Record<string, string> = {}) =>
  entry({
    series_animedb_id: '1',
    series_title: 'Series One',
    series_episodes: '12',
    my_watched_episodes: '5',
    my_status: 'Watching',
    ...overrides,
  });

const manga = (overrides: Record<string, string> = {}) =>
  entry({
    series_mangadb_id: '2',
    series_title: 'Manga One',
    series_chapters: '100',
    my_read_chapters: '20',
    my_status: 'Completed',
    ...overrides,
  });

const fields = {
  title: 'Existing',
  category: 'book' as const,
  creator: '',
  edition: '',
  status: 'planned' as const,
  note: '',
};

beforeEach(() => {
  vi.stubGlobal('DOMParser', DOMParser);
});

describe('tracker import dry run and rollback', () => {
  it('parses anime and manga entries with mapped statuses and progress', () => {
    const rows = parseMalExport(exportXml(anime(), manga()));
    expect(rows).toEqual([
      {
        provider: 'mal',
        providerId: 1,
        kind: 'anime',
        title: 'Series One',
        status: 'active',
        progress: 5,
        total: 12,
      },
      {
        provider: 'mal',
        providerId: 2,
        kind: 'manga',
        title: 'Manga One',
        status: 'finished',
        progress: 20,
        total: 100,
      },
    ]);
  });

  it('rejects wrong roots and invalid entries', () => {
    expect(() => parseMalExport('<myanimelist><anime /></myanimelist>')).not.toThrow();
    expect(() => parseMalExport('<opml />')).toThrow();
    expect(() => parseMalExport(exportXml(anime({ my_status: 'Unknown' })))).toThrow();
    expect(() => parseMalExport(exportXml(anime({ series_animedb_id: '0' })))).toThrow();
    expect(() => parseMalExport(exportXml(anime({ series_title: '  ' })))).toThrow();
    expect(() => parseMalExport(exportXml(anime({ my_watched_episodes: '-1' })))).toThrow();
  });

  it('previews new works and skips existing or repeated entries without writing', () => {
    const data = addWork(journal(undefined), { ...fields, title: 'Manga One' });
    const rows = parseMalExport(exportXml(anime() + anime(), manga()));
    const preview = previewTrackerImport(data, rows);
    expect(preview.add).toHaveLength(1);
    expect(preview.skipped).toBe(2);
    expect(data.works).toHaveLength(1);
    const full = previewTrackerImport(journal(undefined), rows);
    expect(full.add).toHaveLength(2);
    expect(full.skipped).toBe(1);
  });

  it('applies only the previewed works and rolls them back', () => {
    const original = addWork(journal(undefined), fields);
    const rows = parseMalExport(exportXml(anime(), manga()));
    const result = applyTrackerImport(original, rows);
    expect(result.data.works).toHaveLength(3);
    expect(result.data.works[0]!.id).toBe(original.works[0]!.id);
    expect(result.added).toHaveLength(2);
    expect(rollbackTrackerImport(result.data, result.added)).toEqual(original);
    expect(() => applyTrackerImport(original, rows)).not.toThrow();
  });
});
