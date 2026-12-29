import { gzipSync } from 'node:zlib';
import { DOMParser } from 'linkedom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { addWork, journal, setWorkStatus } from './journal';
import {
  applyTrackerImport,
  parseMalExport,
  readMalExport,
  TRACKER_IMPORT_LIMIT,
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
    const result = applyTrackerImport(original, rows, previewTrackerImport(original, rows));
    expect(result.data.works).toHaveLength(3);
    expect(result.data.works[0]!.id).toBe(original.works[0]!.id);
    expect(result.added).toHaveLength(2);
    expect(rollbackTrackerImport(result.data, result.added)).toEqual(original);
    expect(() =>
      applyTrackerImport(original, rows, previewTrackerImport(original, rows)),
    ).not.toThrow();
  });
});

const unwrapped = (kind: 'anime' | 'manga', wrapped: string) =>
  `<${kind}>${wrapped.replace(/^<entry>|<\/entry>$/g, '')}</${kind}>`;
const officialManga = `<manga><manga_mangadb_id>2400123</manga_mangadb_id>
  <manga_title><![CDATA[A Study & A Sequel]]></manga_title><manga_chapters>0</manga_chapters>
  <my_read_chapters>12</my_read_chapters><my_status>On-Hold</my_status></manga>`;
const file = (raw: string) => `<myanimelist><myinfo/>${raw}</myanimelist>`;

describe('MyAnimeList export interoperability', () => {
  it('reads real export-shaped direct anime and manga rows instead of returning a blank preview', async () => {
    const xml = file(unwrapped('anime', anime()) + officialManga);
    const expected = [
      expect.objectContaining({
        title: 'Series One',
        kind: 'anime',
        status: 'active',
        progress: 5,
        total: 12,
      }),
      expect.objectContaining({
        title: 'A Study & A Sequel',
        kind: 'manga',
        status: 'planned',
        providerId: 2400123,
        progress: 12,
        total: 0,
      }),
    ];
    expect(parseMalExport(xml)).toEqual(expected);
    expect(await readMalExport(new Blob([xml]))).toEqual(expected);
    expect(await readMalExport(new Blob([new Uint8Array(gzipSync(xml))]))).toEqual(expected);
  });

  it('rejects ambiguous identifiers, nested fields, document types and inherited status names', () => {
    const animeXml = unwrapped('anime', anime());
    expect(() =>
      parseMalExport(
        file(animeXml.replace('<anime>', '<anime><series_animedb_id>3</series_animedb_id>')),
      ),
    ).toThrow();
    expect(() =>
      parseMalExport(
        file(
          animeXml
            .replace('<series_title>', '<nested><series_title>')
            .replace('</series_title>', '</series_title></nested>'),
        ),
      ),
    ).toThrow();
    expect(() => parseMalExport('<!DOCTYPE myanimelist>' + file(animeXml))).toThrow(
      /document type/,
    );
    expect(() =>
      parseMalExport(file(unwrapped('anime', anime({ my_status: 'constructor' })))),
    ).toThrow();
  });

  it('limits the decompressed UTF-8 file, and never previews corrupt gzip as zero works', async () => {
    const compressed = new Uint8Array(gzipSync(' '.repeat(TRACKER_IMPORT_LIMIT + 1)));
    expect(compressed.length).toBeLessThan(TRACKER_IMPORT_LIMIT);
    await expect(readMalExport(new Blob([compressed]))).rejects.toThrow(/exceeds 2 MiB/);
    await expect(readMalExport(new Blob([new Uint8Array([0x1f, 0x8b, 0])]))).rejects.toThrow(
      /Invalid gzip/,
    );
  });
});

describe('MyAnimeList apply and roll back boundaries', () => {
  it('refuses to add a previously skipped title after another tab deletes its local duplicate', () => {
    const existing = addWork(journal(undefined), { ...fields, title: 'Manga One' });
    const rows = parseMalExport(exportXml(anime(), manga()));
    const reviewed = previewTrackerImport(existing, rows);
    expect(reviewed.add.map((entry) => entry.title)).toEqual(['Series One']);
    const next = journal(undefined);
    expect(() => applyTrackerImport(next, rows, reviewed)).toThrow(
      'Journal changed since this import preview.',
    );
    expect(next.works).toEqual([]);
  });

  it('does not remove any of the imported works after one was edited, and permits a clean rollback', () => {
    const original = addWork(journal(undefined), fields);
    const rows = parseMalExport(exportXml(anime(), manga()));
    const imported = applyTrackerImport(original, rows, previewTrackerImport(original, rows));
    const newer = setWorkStatus(imported.data, imported.added[0]!.id, 'finished');
    expect(() => rollbackTrackerImport(newer, imported.added)).toThrow(
      'Imported works changed after import. Nothing was removed.',
    );
    expect(newer.works.map((work) => work.status)).toEqual(['planned', 'finished', 'finished']);
    expect(rollbackTrackerImport(imported.data, imported.added)).toEqual(original);
  });
});
