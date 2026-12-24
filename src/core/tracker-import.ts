import { addWork, type Category, type Journal, type WorkStatus } from './journal';

export const TRACKER_IMPORT_LIMIT = 2 * 1024 * 1024;

export interface TrackerEntry {
  provider: 'mal';
  providerId: number;
  kind: 'anime' | 'manga';
  title: string;
  status: WorkStatus;
  progress: number;
  total: number;
}

const STATUS: Record<string, WorkStatus> = {
  watching: 'active',
  reading: 'active',
  completed: 'finished',
  'on hold': 'planned',
  paused: 'planned',
  dropped: 'planned',
  'plan to watch': 'wishlist',
  'plan to read': 'wishlist',
};

function text(row: Element, tag: string): string {
  return row.querySelector(tag)?.textContent?.trim() ?? '';
}

function count(raw: string): number {
  if (!/^\d{1,6}$/.test(raw)) throw new Error('Invalid tracker entry.');
  return Number(raw);
}

/** Parse a MyAnimeList XML list export. Local only; nothing is uploaded. */
export function parseMalExport(raw: string): TrackerEntry[] {
  if (new TextEncoder().encode(raw).length > TRACKER_IMPORT_LIMIT)
    throw new Error('Tracker export exceeds 2 MiB.');
  const doc = new DOMParser().parseFromString(raw, 'application/xml');
  if (doc.querySelector('parsererror') || doc.documentElement?.tagName !== 'myanimelist')
    throw new Error('Unsupported tracker export.');
  const entries: TrackerEntry[] = [];
  for (const kind of ['anime', 'manga'] as const) {
    for (const row of doc.querySelectorAll(`${kind} > entry`)) {
      if (entries.length >= 5000) throw new Error('Tracker export has more than 5,000 entries.');
      const idText = text(row, kind === 'anime' ? 'series_animedb_id' : 'series_mangadb_id');
      const providerId = count(idText);
      if (providerId < 1 || providerId > 2147483647) throw new Error('Invalid tracker entry.');
      const title = text(row, 'series_title');
      if (!title || title.length > 200) throw new Error('Invalid tracker entry.');
      const rawStatus = text(row, 'my_status').toLowerCase();
      const status = STATUS[rawStatus];
      if (!status) throw new Error('Invalid tracker entry.');
      const progress = count(
        text(row, kind === 'anime' ? 'my_watched_episodes' : 'my_read_chapters'),
      );
      const total = count(text(row, kind === 'anime' ? 'series_episodes' : 'series_chapters'));
      entries.push({ provider: 'mal', providerId, kind, title, status, progress, total });
    }
  }
  return entries;
}

function category(entry: TrackerEntry): Category {
  return entry.kind === 'anime' ? 'series' : 'book';
}

function workFields(entry: TrackerEntry) {
  return {
    title: entry.title,
    category: category(entry),
    creator: '',
    edition: '',
    status: entry.status,
    note: `Imported from MyAnimeList ${entry.kind} ${entry.providerId}: progress ${entry.progress}/${entry.total || '?'}.`,
  };
}

function importKey(entry: TrackerEntry): string {
  return JSON.stringify([category(entry), entry.title.trim().toLowerCase()]);
}

export function previewTrackerImport(
  data: Journal,
  entries: TrackerEntry[],
): { add: TrackerEntry[]; skipped: number } {
  const seen = new Set(
    data.works.map((work) => JSON.stringify([work.category, work.title.trim().toLowerCase()])),
  );
  const add: TrackerEntry[] = [];
  let skipped = 0;
  for (const entry of entries) {
    if (entry.provider !== 'mal' || !entry.title.trim() || seen.has(importKey(entry))) {
      skipped++;
      continue;
    }
    seen.add(importKey(entry));
    add.push(entry);
  }
  if (data.works.length + add.length > 500) throw new Error('Journal has reached 500 works.');
  return { add, skipped };
}

/** Apply only the previewed rows. The returned IDs let the caller undo this import. */
export function applyTrackerImport(
  data: Journal,
  entries: TrackerEntry[],
): { data: Journal; add: TrackerEntry[]; skipped: number; added: string[] } {
  const preview = previewTrackerImport(data, entries);
  let next = data;
  const added: string[] = [];
  for (const entry of preview.add) {
    const before = next;
    next = addWork(next, workFields(entry));
    const work = next.works.find((row) => !before.works.some((old) => old.id === row.id));
    if (work) added.push(work.id);
  }
  return { ...preview, data: next, added };
}

export function rollbackTrackerImport(data: Journal, added: string[]): Journal {
  const ids = new Set(added);
  if (!ids.size) return data;
  const referenced =
    data.edges.some((row) => ids.has(row.from) || ids.has(row.to)) ||
    data.occurrences.some((row) => ids.has(row.workId)) ||
    (data.editions ?? []).some((row) => ids.has(row.workId)) ||
    (data.libraryLinks ?? []).some((row) => ids.has(row.workId)) ||
    (data.readingBookmarks ?? []).some((row) => ids.has(row.workId)) ||
    (data.listenedChapters ?? []).some((row) => ids.has(row.workId));
  if (referenced)
    throw new Error('Imported works have later changes; remove those changes before rollback.');
  return { ...data, works: data.works.filter((row) => !ids.has(row.id)) };
}
