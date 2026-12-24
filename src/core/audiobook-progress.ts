import { registry } from '../backends';
import { hasDataConsent } from './data-consent';
import {
  addWork,
  journal,
  saveEdition,
  saveReadingBookmark,
  type Journal,
  type ListenedChapter,
  type RemovedListenedChapter,
  type RemovedReadingBookmark,
} from './journal';
import type { Backend, ResolvedMedia } from '../types';

export const BOOK_SEARCH_LIMIT = 10;
export const BOOK_QUERY_LIMIT = 200;

export interface BookSearchOptions {
  candidates?: readonly Backend[];
  consent?: () => Promise<boolean>;
}

function bookKey(row: ResolvedMedia, title: string): string {
  const ids = Object.entries(row.ids)
    .filter(([, value]) => value !== undefined && value !== null && String(value).trim())
    .map(([name, value]) => [name, String(value)] as const)
    .sort(([a], [b]) => a.localeCompare(b));
  return ids.length
    ? JSON.stringify([row.kind, ids])
    : JSON.stringify([row.kind, title.toLowerCase(), row.year ?? null]);
}

export async function searchConnectedBooks(
  query: string,
  options: BookSearchOptions = {},
): Promise<ResolvedMedia[]> {
  const value = typeof query === 'string' ? query.trim() : '';
  if (!value || value.length > BOOK_QUERY_LIMIT) return [];
  const consent = options.consent ?? (() => hasDataConsent('tracker'));
  let allowed = false;
  try {
    allowed = await consent();
  } catch {
    allowed = false;
  }
  if (!allowed) return [];
  const results: ResolvedMedia[] = [];
  const seen = new Set<string>();
  for (const backend of options.candidates ?? registry) {
    if (!backend.supports.includes('novel')) continue;
    let connected = false;
    try {
      connected = await backend.isConnected();
    } catch {
      connected = false;
    }
    if (!connected) continue;
    let found: ResolvedMedia[] = [];
    try {
      const rows = await backend.search(value, 'novel');
      if (Array.isArray(rows)) found = rows;
    } catch {
      continue;
    }
    for (const row of found) {
      if (!row || row.kind !== 'novel') continue;
      if (typeof row.title !== 'string' || row.title.length > 200) continue;
      if (!row.title.trim()) continue;
      if (!row.ids || typeof row.ids !== 'object' || Array.isArray(row.ids)) continue;
      const key = bookKey(row, row.title.trim());
      if (seen.has(key)) continue;
      seen.add(key);
      results.push(row);
      if (results.length >= BOOK_SEARCH_LIMIT) return results;
    }
  }
  return results;
}

export function addCatalogAudiobook(
  data: Journal,
  media: ResolvedMedia,
  editionLabel = 'Audiobook',
): Journal {
  journal(data);
  if (!media || media.kind !== 'novel') throw new Error('Choose a catalog book.');
  const title = typeof media.title === 'string' ? media.title.trim() : '';
  if (!title || title.length > 200) throw new Error('Choose a catalog book.');
  const label = (typeof editionLabel === 'string' ? editionLabel.trim() : '') || 'Audiobook';
  if (label.length > 200) throw new Error('Invalid audiobook edition label.');
  const withWork = addWork(data, {
    title,
    category: 'book',
    creator: '',
    edition: '',
    status: 'planned',
    note: '',
  });
  const workId = withWork.works.at(-1)!.id;
  return saveEdition(withWork, { workId, label, format: 'audiobook' });
}

function requireAudiobookEdition(data: Journal, workId: string, editionId: string): void {
  const edition = (data.editions ?? []).find(
    (row) => row.id === editionId && row.workId === workId,
  );
  if (!edition || edition.format !== 'audiobook') throw new Error('Choose an audiobook edition.');
}

function validChapter(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 100000;
}

export interface AudiobookBookmarkInput {
  workId: string;
  editionId: string;
  chapter: number;
  seconds?: number;
  total?: number;
}

export function saveAudiobookBookmark(
  data: Journal,
  input: AudiobookBookmarkInput,
  now = Date.now(),
): Journal {
  journal(data);
  requireAudiobookEdition(data, input.workId, input.editionId);
  if (!validChapter(input.chapter)) throw new Error('Enter an audiobook chapter.');
  let next = saveReadingBookmark(
    data,
    {
      workId: input.workId,
      editionId: input.editionId,
      unit: 'chapter',
      position: input.chapter,
      ...(input.total !== undefined ? { total: input.total } : {}),
    },
    now,
  );
  if (input.seconds !== undefined) {
    next = saveReadingBookmark(
      next,
      {
        workId: input.workId,
        editionId: input.editionId,
        unit: 'seconds',
        position: input.seconds,
      },
      now,
    );
  }
  return next;
}

export type AudiobookBookmarkUnit = 'chapter' | 'seconds';

export interface AudiobookBookmarkEntryChange {
  unit: AudiobookBookmarkUnit;
  previous?: RemovedReadingBookmark;
}

export interface AudiobookBookmarkChange {
  workId: string;
  editionId: string;
  entries: AudiobookBookmarkEntryChange[];
}

export function saveAudiobookBookmarkReversible(
  data: Journal,
  input: AudiobookBookmarkInput,
  now = Date.now(),
): { data: Journal; change: AudiobookBookmarkChange } {
  journal(data);
  requireAudiobookEdition(data, input.workId, input.editionId);
  if (!validChapter(input.chapter)) throw new Error('Enter an audiobook chapter.');
  const rows = data.readingBookmarks ?? [];
  const entry = (unit: AudiobookBookmarkUnit): AudiobookBookmarkEntryChange => {
    const index = rows.findIndex((row) => row.editionId === input.editionId && row.unit === unit);
    return { unit, ...(index >= 0 ? { previous: { bookmark: rows[index]!, index } } : {}) };
  };
  const entries = [entry('chapter')];
  if (input.seconds !== undefined) entries.push(entry('seconds'));
  return {
    data: saveAudiobookBookmark(data, input, now),
    change: { workId: input.workId, editionId: input.editionId, entries },
  };
}

export function undoAudiobookBookmark(
  data: Journal,
  change: AudiobookBookmarkChange | undefined,
): Journal {
  journal(data);
  if (!change) return data;
  let rows = [...(data.readingBookmarks ?? [])];
  for (const entry of change.entries) {
    const index = rows.findIndex(
      (row) => row.editionId === change.editionId && row.unit === entry.unit,
    );
    if (!entry.previous) {
      if (index >= 0) rows = rows.filter((_, position) => position !== index);
      continue;
    }
    if (index < 0) throw new Error('Bookmark no longer exists.');
    rows.splice(index, 1);
    rows.splice(
      Math.min(Math.max(entry.previous.index, 0), rows.length),
      0,
      entry.previous.bookmark,
    );
  }
  const candidate = { ...data, readingBookmarks: rows };
  journal(candidate);
  return candidate;
}

export interface AudiobookChapterInput {
  workId: string;
  editionId: string;
  chapter: number;
}

export function markAudiobookChapterListened(
  data: Journal,
  input: AudiobookChapterInput,
  now = Date.now(),
): Journal {
  journal(data);
  requireAudiobookEdition(data, input.workId, input.editionId);
  if (!validChapter(input.chapter)) throw new Error('Enter an audiobook chapter.');
  const rows = data.listenedChapters ?? [];
  const previous = rows.find(
    (row) => row.editionId === input.editionId && row.chapter === input.chapter,
  );
  if (previous?.evidence === 'user-confirmed') return data;
  const row: ListenedChapter = {
    id: previous?.id ?? crypto.randomUUID(),
    workId: input.workId,
    editionId: input.editionId,
    chapter: input.chapter,
    evidence: 'user-confirmed',
    updatedAt: now,
  };
  const next = {
    ...data,
    listenedChapters: [...rows.filter((item) => item.id !== previous?.id), row],
  };
  journal(next);
  return next;
}

export interface ListenedChapterChange {
  workId: string;
  editionId: string;
  chapter: number;
  previous?: RemovedListenedChapter;
}

export function markAudiobookChapterListenedReversible(
  data: Journal,
  input: AudiobookChapterInput,
  now = Date.now(),
): { data: Journal; change?: ListenedChapterChange } {
  journal(data);
  requireAudiobookEdition(data, input.workId, input.editionId);
  if (!validChapter(input.chapter)) throw new Error('Enter an audiobook chapter.');
  const rows = data.listenedChapters ?? [];
  const index = rows.findIndex(
    (row) => row.editionId === input.editionId && row.chapter === input.chapter,
  );
  const previous = index >= 0 ? rows[index]! : undefined;
  if (previous?.evidence === 'user-confirmed') return { data };
  const key = { workId: input.workId, editionId: input.editionId, chapter: input.chapter };
  const change: ListenedChapterChange = {
    ...key,
    ...(previous ? { previous: { chapter: previous, index } } : {}),
  };
  return { data: markAudiobookChapterListened(data, input, now), change };
}

export function undoAudiobookListened(
  data: Journal,
  change: ListenedChapterChange | undefined,
): Journal {
  journal(data);
  if (!change) return data;
  const rows = data.listenedChapters ?? [];
  const index = rows.findIndex(
    (row) => row.editionId === change.editionId && row.chapter === change.chapter,
  );
  if (!change.previous) {
    if (index < 0) return data;
    return { ...data, listenedChapters: rows.filter((_, position) => position !== index) };
  }
  if (index < 0) throw new Error('Listened chapter no longer exists.');
  const next = [...rows];
  next.splice(index, 1);
  next.splice(
    Math.min(Math.max(change.previous.index, 0), next.length),
    0,
    change.previous.chapter,
  );
  const candidate = { ...data, listenedChapters: next };
  journal(candidate);
  return candidate;
}

export interface ObservedAudiobookChapterInput extends AudiobookChapterInput {
  observedSeconds: number;
  chapterSeconds: number;
}

export function recordObservedAudiobookChapter(
  data: Journal,
  input: ObservedAudiobookChapterInput,
  now = Date.now(),
): Journal {
  journal(data);
  requireAudiobookEdition(data, input.workId, input.editionId);
  if (!validChapter(input.chapter)) throw new Error('Enter an audiobook chapter.');
  if (
    typeof input.observedSeconds !== 'number' ||
    !Number.isFinite(input.observedSeconds) ||
    input.observedSeconds < 0 ||
    input.observedSeconds > 31536000 ||
    typeof input.chapterSeconds !== 'number' ||
    !Number.isFinite(input.chapterSeconds) ||
    input.chapterSeconds <= 0 ||
    input.chapterSeconds > 31536000
  )
    throw new Error('Enter valid listening and chapter seconds.');
  if (input.observedSeconds < input.chapterSeconds) return data;
  const rows = data.listenedChapters ?? [];
  const previous = rows.find(
    (row) => row.editionId === input.editionId && row.chapter === input.chapter,
  );
  if (previous) return data;
  const row: ListenedChapter = {
    id: crypto.randomUUID(),
    workId: input.workId,
    editionId: input.editionId,
    chapter: input.chapter,
    evidence: 'observed',
    updatedAt: now,
  };
  const next = { ...data, listenedChapters: [...rows, row] };
  journal(next);
  return next;
}
