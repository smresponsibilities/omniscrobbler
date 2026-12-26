import { addWork, type Category, type Journal, type Work, type WorkStatus } from './journal';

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

/** Require each field to be a single, direct text element. CDATA in real exports is text too. */
function text(row: Element, tag: string): string {
  const fields = Array.from(row.children).filter((field) => field.tagName === tag);
  return fields.length === 1 && !fields[0]!.children.length
    ? (fields[0]!.textContent?.trim() ?? '')
    : '';
}

function count(raw: string, digits = 6): number {
  if (raw.length > digits || !/^\d+$/.test(raw)) throw new Error('Invalid tracker entry.');
  return Number(raw);
}

function parseEntry(row: Element, kind: TrackerEntry['kind'], wrapped: boolean): TrackerEntry {
  const anime = kind === 'anime';
  const mangaPrefix = wrapped && text(row, 'series_mangadb_id') ? 'series' : 'manga';
  const providerId = count(
    text(row, anime ? 'series_animedb_id' : `${mangaPrefix}_mangadb_id`),
    10,
  );
  if (providerId < 1 || providerId > 2_147_483_647) throw new Error('Invalid tracker entry.');
  const title = text(row, anime ? 'series_title' : `${mangaPrefix}_title`);
  if (!title || title.length > 200) throw new Error('Invalid tracker entry.');
  const rawStatus = text(row, 'my_status')
    .toLowerCase()
    .replace(/\s*-\s*/g, ' ');
  const status = Object.hasOwn(STATUS, rawStatus) ? STATUS[rawStatus] : undefined;
  if (!status) throw new Error('Invalid tracker entry.');
  const progress = count(text(row, anime ? 'my_watched_episodes' : 'my_read_chapters'));
  const total = count(text(row, anime ? 'series_episodes' : `${mangaPrefix}_chapters`));
  return { provider: 'mal', providerId, kind, title, status, progress, total };
}

/** Public export layout: myanimelist contains one direct anime or manga element per work. */
export function parseMalExport(raw: string): TrackerEntry[] {
  if (new TextEncoder().encode(raw).length > TRACKER_IMPORT_LIMIT)
    throw new Error('Tracker export exceeds 2 MiB.');
  if (/<!DOCTYPE\b/i.test(raw)) throw new Error('Tracker export must not contain a document type.');
  const doc = new DOMParser().parseFromString(raw, 'application/xml');
  const root = doc.documentElement;
  if (doc.querySelector('parsererror') || root?.tagName !== 'myanimelist')
    throw new Error('Unsupported tracker export.');
  const entries: TrackerEntry[] = [];
  for (const row of Array.from(root.children)) {
    const kind = row.tagName;
    if (kind === 'myinfo') continue;
    if (kind !== 'anime' && kind !== 'manga') throw new Error('Unsupported tracker export.');
    const children = Array.from(row.children);
    const wrapped = children.some((child) => child.tagName === 'entry');
    // Retain compatibility with the older grouped format without treating nested metadata as data.
    if (wrapped && children.some((child) => child.tagName !== 'entry'))
      throw new Error('Invalid tracker entry.');
    for (const entry of wrapped ? children : children.length ? [row] : []) {
      if (entries.length >= 5000) throw new Error('Tracker export has more than 5,000 entries.');
      entries.push(parseEntry(entry, kind, wrapped));
    }
  }
  return entries;
}

/** Read plain UTF-8 or the gzip file supplied by the exporter without buffering oversized output. */
export async function readMalExport(file: Blob): Promise<TrackerEntry[]> {
  if (file.size > TRACKER_IMPORT_LIMIT) throw new Error('Tracker export exceeds 2 MiB.');
  const signature = new Uint8Array(await file.slice(0, 2).arrayBuffer());
  const gzip = signature[0] === 0x1f && signature[1] === 0x8b;
  const stream = gzip ? file.stream().pipeThrough(new DecompressionStream('gzip')) : file.stream();
  const reader = stream.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let byteCount = 0;
  let complete = false;
  const chunks: string[] = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        complete = true;
        break;
      }
      byteCount += value.byteLength;
      if (byteCount > TRACKER_IMPORT_LIMIT) throw new RangeError('Tracker export exceeds 2 MiB.');
      chunks.push(decoder.decode(value, { stream: true }));
    }
    chunks.push(decoder.decode());
  } catch (cause) {
    if (cause instanceof RangeError) throw cause;
    throw new Error(gzip ? 'Invalid gzip tracker export.' : 'Invalid UTF-8 tracker export.');
  } finally {
    if (!complete) await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  return parseMalExport(chunks.join(''));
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

export interface TrackerPreview {
  add: TrackerEntry[];
  skipped: number;
}

export function previewTrackerImport(
  data: Journal,
  entries: readonly TrackerEntry[],
): TrackerPreview {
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

/** Recompute conflicts under the Journal lock and require the exact reviewed applicable rows. */
export function applyTrackerImport(
  data: Journal,
  entries: readonly TrackerEntry[],
  reviewed: TrackerPreview,
): { data: Journal; added: Work[] } {
  const preview = previewTrackerImport(data, entries);
  if (
    preview.add.length !== reviewed.add.length ||
    preview.add.some((entry, i) => JSON.stringify(entry) !== JSON.stringify(reviewed.add[i]))
  ) {
    throw new Error('Journal changed since this import preview. Select the file again.');
  }
  let next = data;
  const added: Work[] = [];
  for (const entry of preview.add) {
    next = addWork(next, workFields(entry));
    added.push({ ...next.works.at(-1)! });
  }
  return { data: next, added };
}

export function rollbackTrackerImport(data: Journal, imported: readonly Work[]): Journal {
  const ids = new Set(imported.map((work) => work.id));
  if (!ids.size) return data;
  const current = new Map(data.works.map((work) => [work.id, work]));
  if (
    imported.some((work) => {
      const live = current.get(work.id);
      return (
        !live ||
        live.title !== work.title ||
        live.category !== work.category ||
        live.creator !== work.creator ||
        live.edition !== work.edition ||
        live.note !== work.note ||
        live.status !== work.status
      );
    })
  ) {
    throw new Error('Imported works changed after import. Nothing was removed.');
  }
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
