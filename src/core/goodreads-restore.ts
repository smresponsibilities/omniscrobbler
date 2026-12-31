import { canonicalIsbn } from './isbn';
import {
  addWork,
  saveEdition,
  type Journal,
  type Work,
  type WorkEdition,
  type WorkStatus,
} from './journal';
import { csvRows } from './netflix-import';
import { rollbackTrackerImport } from './tracker-import';

const CAP = 2 * 1024 * 1024;
const SHELF: Readonly<Record<string, WorkStatus>> = {
  'to-read': 'wishlist',
  'currently-reading': 'active',
  read: 'finished',
};
interface Book {
  title: string;
  author: string;
  isbn: string;
  status: WorkStatus;
  date?: string;
}
export interface GoodreadsFile {
  rows: Book[];
  invalid: number;
}
export interface GoodreadsReview {
  add: Book[];
  skipped: number;
}
export interface GoodreadsReceipt {
  work: Work;
  edition: WorkEdition;
}

function isbnCell(value: string) {
  const raw = value.trim();
  // Goodreads can emit exactly this quoted spreadsheet literal; nothing is evaluated.
  return canonicalIsbn(/^="[0-9Xx-]+"$/.test(raw) ? raw.slice(2, -1) : raw);
}
function dateCell(value: string) {
  const day = value.trim().replaceAll('/', '-');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return;
  const valid = new Date(day + 'T00:00:00Z');
  return Number.isFinite(+valid) && valid.toISOString().slice(0, 10) === day ? day : undefined;
}
export async function readGoodreadsFile(file: Blob): Promise<GoodreadsFile> {
  if (!file.size || file.size > CAP) throw new Error('Read a Goodreads CSV no larger than 2 MiB.');
  const raw = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
  const [header, ...records] = csvRows(raw, 64, 'Too many Goodreads columns.', CAP);
  if (!header) throw new Error('Missing Goodreads headers.');
  const names = header.map((value) => value.trim().toLowerCase());
  const title = names.indexOf('title'),
    author = names.indexOf('author'),
    first = names.indexOf('isbn13'),
    second = names.indexOf('isbn'),
    shelf = names.indexOf('exclusive shelf'),
    date = names.indexOf('date read');
  if (
    new Set(names).size !== names.length ||
    title < 0 ||
    author < 0 ||
    (first < 0 && second < 0) ||
    shelf < 0
  )
    throw new Error('Missing unique Title, Author, ISBN/ISBN13 and Exclusive Shelf headers.');
  const result: GoodreadsFile = { rows: [], invalid: 0 };
  for (const record of records) {
    const name = (record[title] ?? '').trim(),
      writer = (record[author] ?? '').trim(),
      shelfRaw = record[shelf]?.trim() ?? '';
    const isbn13 = isbnCell(record[first] ?? ''),
      isbn10 = isbnCell(record[second] ?? '');
    const isbn = isbn13 ?? isbn10,
      status = Object.hasOwn(SHELF, shelfRaw) ? SHELF[shelfRaw] : undefined;
    if (
      record.length !== header.length ||
      !name ||
      name.length > 200 ||
      writer.length > 200 ||
      !isbn ||
      !status ||
      (isbn13 && isbn10 && isbn13 !== isbn10)
    ) {
      result.invalid++;
      continue;
    }
    const day = status === 'finished' ? dateCell(record[date] ?? '') : undefined;
    result.rows.push({ title: name, author: writer, isbn, status, ...(day ? { date: day } : {}) });
  }
  return result;
}

function workKey(title: string, author: string) {
  return JSON.stringify([
    title.normalize('NFC').trim().toLowerCase(),
    author.normalize('NFC').trim().toLowerCase(),
  ]);
}
export function reviewGoodreads(data: Journal, file: GoodreadsFile): GoodreadsReview {
  const knownIsbn = new Set((data.editions ?? []).flatMap((e) => (e.isbn ? [e.isbn] : [])));
  const knownTitles = new Set(
    data.works.filter((w) => w.category === 'book').map((w) => workKey(w.title, w.creator)),
  );
  const next: GoodreadsReview = { add: [], skipped: file.invalid };
  const seen = new Map<string, Book>();
  for (const row of file.rows) {
    const previous = seen.get(row.isbn);
    if (previous && JSON.stringify(previous) !== JSON.stringify(row))
      throw new Error('The file contains conflicting entries for one ISBN.');
    seen.set(row.isbn, row);
    const key = workKey(row.title, row.author);
    if (knownIsbn.has(row.isbn) || knownTitles.has(key)) {
      next.skipped++;
      continue;
    }
    next.add.push({ ...row });
    knownIsbn.add(row.isbn);
    knownTitles.add(key);
  }
  if (data.works.length + next.add.length > 500) throw new Error('Journal has reached 500 works.');
  return next;
}
export function commitGoodreads(data: Journal, file: GoodreadsFile, reviewed: GoodreadsReview) {
  const fresh = reviewGoodreads(data, file);
  if (JSON.stringify(fresh) !== JSON.stringify(reviewed))
    throw new Error('Journal changed. Preview the file again.');
  let next = data;
  const added: GoodreadsReceipt[] = [];
  for (const row of fresh.add) {
    next = addWork(next, {
      title: row.title,
      creator: row.author,
      category: 'book',
      edition: '',
      status: row.status,
      // Book date is source metadata; it must not claim a logged reading session or add minutes.
      note: row.date ? 'Goodreads read date: ' + row.date : 'Imported from Goodreads CSV.',
    });
    const work = next.works.at(-1)!;
    next = saveEdition(next, {
      workId: work.id,
      label: 'Imported Goodreads edition',
      format: 'other',
      isbn: row.isbn,
    });
    added.push({ work: { ...work }, edition: { ...next.editions!.at(-1)! } });
  }
  return { data: next, added };
}
export function undoGoodreads(data: Journal, added: readonly GoodreadsReceipt[]) {
  const ids = new Set(added.map((r) => r.work.id));
  const editions = (data.editions ?? []).filter((e) => ids.has(e.workId));
  if (
    editions.length !== added.length ||
    !added.every(({ edition }) =>
      editions.some(
        (live) =>
          Object.keys(live).length === Object.keys(edition).length &&
          (Object.keys(edition) as (keyof WorkEdition)[]).every(
            (key) => Object.hasOwn(live, key) && live[key] === edition[key],
          ),
      ),
    )
  )
    throw new Error('An imported edition changed. Nothing was removed.');
  return rollbackTrackerImport(
    { ...data, editions: (data.editions ?? []).filter((e) => !ids.has(e.workId)) },
    added.map((r) => r.work),
  );
}
