import {
  JOURNAL_KEY,
  JOURNAL_ARCHIVE_LIMIT_BYTES,
  JOURNAL_STORAGE_LIMIT_BYTES,
  CATEGORIES,
  RELATIONS,
  WORK_STATUSES,
  journal,
  type Journal,
} from './journal';
import { get, update } from './storage';

type ObjectRow = Record<string, unknown>;
const isObject = (value: unknown): value is ObjectRow =>
  !!value && typeof value === 'object' && !Array.isArray(value);
function object(value: unknown, keys: string[]): ObjectRow {
  if (!isObject(value) || Object.keys(value).some((key) => !keys.includes(key)))
    throw new Error('Unexpected journal fields.');
  return value;
}
function text(value: unknown, max: number, nonempty = false): value is string {
  return typeof value === 'string' && value.length <= max && (!nonempty || !!value.trim());
}
function id(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
}
function rows(value: unknown, limit: number): unknown[] {
  if (!Array.isArray(value) || value.length > limit) throw new Error('Invalid journal array.');
  return value;
}
function unique(values: string[]) {
  if (new Set(values).size !== values.length) throw new Error('Duplicate journal identity.');
}
function date(value: unknown): boolean {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value + 'T00:00:00Z');
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/** Restore only the extension's own JSON export. No remote delivery or ledger writes. */
export function parseJournalRestore(raw: string): Journal {
  if (new TextEncoder().encode(raw).length > JOURNAL_ARCHIVE_LIMIT_BYTES)
    throw new Error('Journal file exceeds 2 MiB.');
  const root = object(JSON.parse(raw), [
    'version',
    'provenance',
    'works',
    'occurrences',
    'edges',
    'editions',
    'libraryLinks',
    'readingBookmarks',
    'listenedChapters',
  ]);
  if (root.version !== 1 || root.provenance !== 'manual-local-journal')
    throw new Error('Unsupported journal export.');
  const works = rows(root.works, 500).map((value) => {
    const r = object(value, ['id', 'title', 'category', 'creator', 'edition', 'status', 'note']);
    if (
      !id(r.id) ||
      !text(r.title, 200, true) ||
      !text(r.creator, 200) ||
      !text(r.edition, 200) ||
      !CATEGORIES.some((item) => item === r.category) ||
      !WORK_STATUSES.some((item) => item === r.status) ||
      (r.note !== undefined && !text(r.note, 2000))
    )
      throw new Error('Invalid work.');
    return { ...r, note: r.note ?? '' } as unknown as Journal['works'][number];
  });
  unique(works.map((row) => row.id));
  const ids = new Set(works.map((row) => row.id));
  const occurrences = rows(root.occurrences === undefined ? [] : root.occurrences, 5000).map(
    (value) => {
      const r = object(value, [
        'id',
        'workId',
        'editionId',
        'date',
        'minutes',
        'completed',
        'provenance',
      ]);
      if (
        !id(r.id) ||
        !id(r.workId) ||
        !ids.has(r.workId) ||
        (r.editionId !== undefined && !id(r.editionId)) ||
        !date(r.date) ||
        typeof r.minutes !== 'number' ||
        !Number.isSafeInteger(r.minutes) ||
        r.minutes < 0 ||
        r.minutes > 1440 ||
        typeof r.completed !== 'boolean' ||
        r.provenance !== 'self-reported'
      )
        throw new Error('Invalid self-reported session.');
      return r as unknown as Journal['occurrences'][number];
    },
  );
  unique(occurrences.map((row) => row.id));
  const edges = rows(root.edges, 2000).map((value) => {
    const r = object(value, ['id', 'from', 'to', 'relation']);
    if (
      !id(r.id) ||
      !id(r.from) ||
      !id(r.to) ||
      r.from === r.to ||
      !ids.has(r.from) ||
      !ids.has(r.to) ||
      !RELATIONS.some((item) => item === r.relation)
    )
      throw new Error('Invalid relationship.');
    return r as unknown as Journal['edges'][number];
  });
  unique(edges.map((row) => row.id));
  unique(edges.map((row) => JSON.stringify([row.from, row.to, row.relation])));
  const editions = rows(root.editions === undefined ? [] : root.editions, 1000).map((value) => {
    const r = object(value, ['id', 'workId', 'label', 'format', 'isbn']);
    if (!id(r.id) || !id(r.workId)) throw new Error('Invalid edition identity.');
    return r;
  });
  const readingBookmarks = rows(
    root.readingBookmarks === undefined ? [] : root.readingBookmarks,
    1000,
  ).map((value) => {
    const r = object(value, [
      'id',
      'workId',
      'editionId',
      'unit',
      'position',
      'total',
      'updatedAt',
    ]);
    if (!id(r.id) || !id(r.workId) || !id(r.editionId))
      throw new Error('Invalid bookmark identity.');
    return r;
  });
  const listenedChapters = rows(
    root.listenedChapters === undefined ? [] : root.listenedChapters,
    5000,
  ).map((value) => {
    const r = object(value, ['id', 'workId', 'editionId', 'chapter', 'evidence', 'updatedAt']);
    if (!id(r.id) || !id(r.workId) || !id(r.editionId))
      throw new Error('Invalid listened chapter identity.');
    return r;
  });
  const libraryLinks = rows(root.libraryLinks === undefined ? [] : root.libraryLinks, 2000).map(
    (value) => {
      const r = object(value, ['key', 'kind', 'workId', 'editionId']);
      if (!id(r.workId) || (r.editionId !== undefined && !id(r.editionId)))
        throw new Error('Invalid Library link identity.');
      return r;
    },
  );
  const result = journal({
    version: 1,
    works,
    occurrences,
    edges,
    ...(root.editions === undefined ? {} : { editions }),
    ...(root.readingBookmarks === undefined ? {} : { readingBookmarks }),
    ...(root.listenedChapters === undefined ? {} : { listenedChapters }),
    ...(root.libraryLinks === undefined ? {} : { libraryLinks }),
  });
  if (new TextEncoder().encode(JSON.stringify(result)).length > JOURNAL_STORAGE_LIMIT_BYTES)
    throw new Error('Journal storage limit exceeded.');
  return result;
}
export function journalIsEmpty(data: Journal): boolean {
  return (
    !data.works.length &&
    !data.occurrences.length &&
    !data.edges.length &&
    !data.editions?.length &&
    !data.libraryLinks?.length &&
    !data.readingBookmarks?.length &&
    !data.listenedChapters?.length
  );
}
export async function previewJournalRestore(raw: string) {
  const data = parseJournalRestore(raw);
  if (!journalIsEmpty(journal(await get(JOURNAL_KEY))))
    throw new Error('Restore requires an empty journal.');
  return data;
}
export async function restoreJournal(raw: string): Promise<void> {
  const incoming = parseJournalRestore(raw);
  if (typeof navigator === 'undefined' || typeof navigator.locks?.request !== 'function')
    throw new Error('Cross-context storage locking unavailable.');
  await update(JOURNAL_KEY, (current) => {
    if (!journalIsEmpty(journal(current))) throw new Error('Journal changed; no records restored.');
    return incoming;
  });
}
