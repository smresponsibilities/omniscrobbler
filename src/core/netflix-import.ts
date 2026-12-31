import { viewedActivityStore } from './viewing-import-review';

export const NETFLIX_IMPORT_KEY = 'imports:netflix';
export const MAX_NETFLIX_BYTES = 2 * 1024 * 1024;
const MAX_ROWS = 5000;
export type DateOrder = 'mdy' | 'dmy';
export interface ViewingActivity {
  title: string;
  date: string;
  ordinal: number;
}

/** Bounded RFC 4180 subset. Quotes, escaped quotes, CRLF and multiline titles are supported. */
export function csvRows(
  text: string,
  maxColumns = 2,
  columnError = 'Expected only Title and Date columns.',
  maxBytes = MAX_NETFLIX_BYTES,
): string[][] {
  if (new TextEncoder().encode(text).length > maxBytes) {
    throw new Error('CSV exceeds ' + maxBytes / (1024 * 1024) + ' MiB.');
  }
  text = text.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let closed = false;
  const endField = () => {
    row.push(field);
    if (row.length > maxColumns) throw new Error(columnError);
    field = '';
    closed = false;
  };
  const endRow = () => {
    endField();
    if (row.some((cell) => cell.trim())) rows.push(row);
    if (rows.length > MAX_ROWS + 1) throw new Error('CSV exceeds 5,000 activity rows.');
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        quoted = false;
        closed = true;
      } else field += ch;
    } else if (ch === ',') endField();
    else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      endRow();
    } else if (ch === '"' && !field && !closed) quoted = true;
    else {
      if (ch === '"' || closed) throw new Error('Malformed CSV quoting.');
      field += ch;
    }
    if (field.length > 4096) throw new Error('CSV field exceeds 4,096 characters.');
  }
  if (quoted) throw new Error('Unclosed CSV quote.');
  if (field || row.length || closed) endRow();
  return rows;
}

function isoDay(raw: string, order: DateOrder): string | undefined {
  let year: number;
  let month: number;
  let day: number;
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw.trim());
  const local = /^(\d{1,2})[/.](\d{1,2})[/.](\d{2}|\d{4})$/.exec(raw.trim());
  if (iso) {
    year = Number(iso[1]);
    month = Number(iso[2]);
    day = Number(iso[3]);
  } else if (local) {
    year = Number(local[3]);
    if (local[3]?.length === 2) year += 2000;
    month = Number(local[order === 'mdy' ? 1 : 2]);
    day = Number(local[order === 'mdy' ? 2 : 1]);
  } else return undefined;
  if (year < 1997 || year > 2099 || month < 1 || month > 12 || day < 1 || day > 31)
    return undefined;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return undefined;
  return date.toISOString().slice(0, 10);
}

export function activityKey(row: ViewingActivity): string {
  return JSON.stringify([row.title, row.date, row.ordinal]);
}

export function parseNetflixActivity(
  text: string,
  order: DateOrder,
): { rows: ViewingActivity[]; invalid: number } {
  const [header, ...body] = csvRows(text);
  if (header?.length !== 2 || header[0]?.trim() !== 'Title' || header[1]?.trim() !== 'Date') {
    throw new Error('Expected Netflix Viewing activity CSV with Title,Date header.');
  }
  const rows: ViewingActivity[] = [];
  const counts = new Map<string, number>();
  let invalid = 0;
  for (const row of body) {
    const title = row[0]?.trim();
    const date = isoDay(row[1] ?? '', order);
    if (!title || !date || row.length !== 2) {
      invalid++;
      continue;
    }
    const key = JSON.stringify([title, date]);
    const ordinal = (counts.get(key) ?? 0) + 1;
    counts.set(key, ordinal);
    rows.push({ title, date, ordinal });
  }
  return { rows, invalid };
}

function validActivity(value: unknown): value is ViewingActivity {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const row = value as Partial<ViewingActivity>;
  return (
    typeof row.title === 'string' &&
    !!row.title.trim() &&
    typeof row.date === 'string' &&
    isoDay(row.date, 'mdy') === row.date &&
    typeof row.ordinal === 'number' &&
    Number.isSafeInteger(row.ordinal) &&
    row.ordinal > 0
  );
}

export function mergeNetflixActivity(
  existing: readonly ViewingActivity[],
  incoming: readonly ViewingActivity[],
): { rows: ViewingActivity[]; added: number } {
  const map = new Map(existing.map((row) => [activityKey(row), row]));
  const before = map.size;
  for (const row of incoming) map.set(activityKey(row), row);
  const rows = [...map.values()].sort(
    (a, b) =>
      b.date.localeCompare(a.date) || a.title.localeCompare(b.title) || a.ordinal - b.ordinal,
  );
  if (
    rows.length > MAX_ROWS ||
    new TextEncoder().encode(JSON.stringify(rows)).length > MAX_NETFLIX_BYTES
  ) {
    throw new Error('Imported activity exceeds the local limit. No rows were changed.');
  }
  return { rows, added: map.size - before };
}

const reviewedActivity = viewedActivityStore(
  NETFLIX_IMPORT_KEY,
  validActivity,
  mergeNetflixActivity,
);

export const reviewNetflixActivity = reviewedActivity.review;
export const importNetflixActivity = reviewedActivity.apply;
export const importNetflixActivityReversible = reviewedActivity.applyReversible;
export const clearNetflixActivity = reviewedActivity.clear;
