import { registry } from '../backends';
import { hasDataConsent } from './data-consent';
import {
  addWork,
  journal,
  saveEdition,
  saveReadingBookmark,
  readingBookmark,
  sameReadingBookmark,
  listenedChapterSnapshot,
  sameListenedChapter,
  undoReadingBookmarkChanges,
  BookmarkReviewChanged,
  type Journal,
  type ListenedChapter,
  type RemovedListenedChapter,
  type ReadingBookmark,
  type ReadingBookmarkChange,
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

export interface AudiobookBookmarkChange {
  entries: ReadingBookmarkChange[];
}
export type AudiobookBookmarkReview = Record<AudiobookBookmarkUnit, ReadingBookmark | undefined>;

export function saveAudiobookBookmarkReversible(
  data: Journal,
  input: AudiobookBookmarkInput,
  now = Date.now(),
  review?: AudiobookBookmarkReview,
): { data: Journal; change: AudiobookBookmarkChange } {
  journal(data);
  requireAudiobookEdition(data, input.workId, input.editionId);
  if (!validChapter(input.chapter)) throw new Error('Enter an audiobook chapter.');
  const units: AudiobookBookmarkUnit[] = ['chapter'];
  if (input.seconds !== undefined) units.push('seconds');
  // Compare both values before changing either member of the grouped update.
  if (
    review &&
    units.some(
      (unit) => !sameReadingBookmark(readingBookmark(data, input.editionId, unit), review[unit]),
    )
  )
    throw new BookmarkReviewChanged();

  const next = saveAudiobookBookmark(data, input, now);
  const rows = data.readingBookmarks ?? [];
  return {
    data: next,
    change: {
      entries: units.map((unit) => {
        const index = rows.findIndex(
          (row) => row.editionId === input.editionId && row.unit === unit,
        );
        return {
          written: readingBookmark(next, input.editionId, unit)!,
          ...(index >= 0 ? { previous: { bookmark: rows[index]!, index } } : {}),
        };
      }),
    },
  };
}

export function undoAudiobookBookmark(
  data: Journal,
  change: AudiobookBookmarkChange | undefined,
): Journal {
  journal(data);
  return change ? undoReadingBookmarkChanges(data, change.entries) : data;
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
  written: ListenedChapter;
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
  const next = markAudiobookChapterListened(data, input, now);
  const written = next.listenedChapters!.find(
    (row) => row.editionId === key.editionId && row.chapter === key.chapter,
  )!;
  return {
    data: next,
    change: {
      ...key,
      written: listenedChapterSnapshot(written),
      ...(previous ? { previous: { chapter: listenedChapterSnapshot(previous), index } } : {}),
    },
  };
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
  if (index < 0 && !change.previous) return data;
  if (!sameListenedChapter(rows[index], change.written))
    throw new Error('This listened chapter changed after your edit. Nothing was undone.');
  if (!change.previous)
    return { ...data, listenedChapters: rows.filter((_, position) => position !== index) };
  const next = [...rows];
  next.splice(index, 1);
  next.splice(
    Math.min(Math.max(change.previous.index, 0), next.length),
    0,
    listenedChapterSnapshot(change.previous.chapter),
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
