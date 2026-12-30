import type { ScrobbleEvent } from '../types';

export const LETTERBOXD_HEADER = 'Title,Year,WatchedDate,Rating10,Rewatch,Tags,Review\r\n';
export const LETTERBOXD_FILE_LIMIT_BYTES = 1_000_000;
const MAX_ROWS = 25_000;
const utf8 = new TextEncoder();
export interface LetterboxdEntry {
  title: string;
  year?: number;
  watchedDate?: string;
  rating10?: number;
  rewatch?: boolean;
  tags?: readonly string[];
  review?: string;
}
export interface LetterboxdPart {
  filename: string;
  content: string;
  byteLength: number;
}

function validDay(day: string) {
  if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(day)) return false;
  const utc = new Date(day + 'T00:00:00Z');
  return Number.isFinite(+utc) && utc.toISOString().slice(0, 10) === day;
}

function csvText(raw: unknown, max: number) {
  if (
    typeof raw !== 'string' ||
    raw.length > max ||
    [...raw].some((char) => {
      const code = char.charCodeAt(0);
      return (code < 32 && ![9, 10, 13].includes(code)) || code === 127;
    })
  )
    throw new Error('Invalid Letterboxd text.');
  // Do not let spreadsheet formula syntax through, even after invisible prefixes.
  const dangerous = /^[\t\r\n]|^[\p{White_Space}\p{Cf}]*[=+@-]/u.test(raw.normalize('NFKC'));
  const value = dangerous ? "'" + raw : raw;
  return /[",\r\n]/.test(value) ? '"' + value.replaceAll('"', '""') + '"' : value;
}

function line(row: LetterboxdEntry): string {
  if (!row?.title?.trim()) throw new Error('A film title is required.');
  if (row.year !== undefined && (!Number.isInteger(row.year) || row.year < 1870 || row.year > 9999))
    throw new Error('Invalid film year.');
  if (row.watchedDate !== undefined && !validDay(row.watchedDate))
    throw new Error('Use a valid calendar date (YYYY-MM-DD).');
  if (
    row.rating10 !== undefined &&
    (!Number.isInteger(row.rating10) || row.rating10 < 1 || row.rating10 > 10)
  )
    throw new Error('Rating must be an integer from 1 to 10.');
  if (row.rewatch !== undefined && typeof row.rewatch !== 'boolean')
    throw new Error('Invalid rewatch flag.');
  if (
    (!row.watchedDate && (row.rewatch || row.tags?.length)) ||
    (row.tags &&
      (row.tags.length > 50 ||
        row.tags.some((tag) => typeof tag !== 'string' || !tag.trim() || /[,\r\n]/.test(tag))))
  )
    throw new Error(
      'Tags and rewatches need a diary date; tags cannot contain commas or line breaks.',
    );
  // Keep this a text export: Letterboxd treats raw Review as HTML.
  const review = row.review ?? '';
  csvText(review, 8192);
  const safeReview = review
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
  return (
    [
      csvText(row.title, 500),
      row.year ?? '',
      row.watchedDate ?? '',
      row.rating10 ?? '',
      row.rewatch ?? '',
      csvText(row.tags?.join(',') ?? '', 4096),
      csvText(safeReview, 40960),
    ].join(',') + '\r\n'
  );
}

/** Deterministic UTF-8 parts in input order; each is strictly below Letterboxd's 1 MB limit. */
export function letterboxdFiles(
  entries: readonly LetterboxdEntry[],
  limit = LETTERBOXD_FILE_LIMIT_BYTES,
): LetterboxdPart[] {
  if (
    !entries.length ||
    entries.length > MAX_ROWS ||
    !Number.isSafeInteger(limit) ||
    limit > LETTERBOXD_FILE_LIMIT_BYTES ||
    limit <= LETTERBOXD_HEADER.length
  )
    throw new Error('No eligible number of films to export.');
  const parts: LetterboxdPart[] = [];
  let lines = [LETTERBOXD_HEADER];
  let byteLength = LETTERBOXD_HEADER.length;
  const flush = () => {
    parts.push({
      filename: 'letterboxd-' + String(parts.length + 1).padStart(3, '0') + '.csv',
      content: lines.join(''),
      byteLength,
    });
    lines = [LETTERBOXD_HEADER];
    byteLength = LETTERBOXD_HEADER.length;
  };
  for (const entry of entries) {
    const data = line(entry);
    const size = utf8.encode(data).length;
    if (LETTERBOXD_HEADER.length + size >= limit)
      throw new Error('A film row cannot fit in one import file.');
    if (byteLength + size >= limit) flush();
    lines.push(data);
    byteLength += size;
  }
  flush();
  return parts;
}

export function letterboxdHistory(
  events: readonly ScrobbleEvent[],
  timeZone: string,
): LetterboxdEntry[] {
  const day = new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone,
  });
  return events
    .filter(
      (event) =>
        event.state.kind === 'movie' &&
        !event.startedOnly &&
        !event.state.live &&
        event.lastError !== 'Cancelled by user' &&
        event.resolved?.kind !== 'show' &&
        event.resolved?.kind !== 'anime',
    )
    .map((event) => {
      const parts = new Map(
        day.formatToParts(event.createdAt).map((part) => [part.type, part.value]),
      );
      return {
        title: event.resolved?.title || event.reviewTitle || event.state.rawTitle,
        year: event.resolved?.year ?? event.state.year,
        watchedDate:
          event.manualDate ?? parts.get('year') + '-' + parts.get('month') + '-' + parts.get('day'),
      };
    });
}
