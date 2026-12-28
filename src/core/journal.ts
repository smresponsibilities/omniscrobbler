import { get, update } from './storage';
import { canonicalIsbn } from './isbn';
import type { MediaKind } from '../types';

export const JOURNAL_KEY = 'journal:v1';
export const JOURNAL_STORAGE_LIMIT_BYTES = 1024 * 1024;
// Portable JSON may include formatting and a small export envelope. This is a file
// read/parse bound, not a higher limit on persisted Journal records.
export const JOURNAL_ARCHIVE_LIMIT_BYTES = 2 * JOURNAL_STORAGE_LIMIT_BYTES;
export const CATEGORIES = [
  'music',
  'game',
  'book',
  'film',
  'series',
  'article',
  'podcast',
  'course',
  'other',
] as const;
export const RELATIONS = [
  'related-to',
  'part-of',
  'cites',
  'explains',
  'prerequisite-for',
  'revisits',
] as const;
export type Category = (typeof CATEGORIES)[number];
export type Relation = (typeof RELATIONS)[number];
export const WORK_STATUSES = ['planned', 'wishlist', 'active', 'finished'] as const;
export type WorkStatus = (typeof WORK_STATUSES)[number];

export interface Work {
  id: string;
  title: string;
  category: Category;
  creator: string;
  edition: string;
  status: WorkStatus;
  note: string;
}
export interface WorkEdition {
  id: string;
  workId: string;
  label: string;
  format: 'print' | 'ebook' | 'audiobook' | 'pdf' | 'other';
  isbn?: string;
}
export interface ManualOccurrence {
  id: string;
  workId: string;
  editionId?: string;
  date: string;
  minutes: number;
  completed: boolean;
  provenance: 'self-reported';
}
export interface Edge {
  id: string;
  from: string;
  to: string;
  relation: Relation;
}
export interface LibraryWorkLink {
  key: string;
  kind: MediaKind;
  workId: string;
  editionId?: string;
}
export interface ReadingBookmark {
  id: string;
  workId: string;
  editionId: string;
  unit: 'page' | 'chapter' | 'percent' | 'seconds';
  position: number;
  total?: number;
  updatedAt: number;
}
export interface ListenedChapter {
  id: string;
  workId: string;
  editionId: string;
  chapter: number;
  evidence: 'user-confirmed' | 'observed';
  updatedAt: number;
}
export interface Journal {
  version: 1;
  works: Work[];
  occurrences: ManualOccurrence[];
  edges: Edge[];
  /** Additive v1 field; legacy free-text editions remain untouched. */
  editions?: WorkEdition[];
  libraryLinks?: LibraryWorkLink[];
  readingBookmarks?: ReadingBookmark[];
  listenedChapters?: ListenedChapter[];
}

export function journal(raw: unknown): Journal {
  if (raw === undefined || raw === null)
    return { version: 1, works: [], occurrences: [], edges: [] };
  const value = raw as Journal;
  if (
    value.version !== 1 ||
    !Array.isArray(value.works) ||
    !Array.isArray(value.occurrences) ||
    !Array.isArray(value.edges)
  ) {
    throw new Error('Unsupported journal data; existing data preserved.');
  }
  validateEditions(value);
  validateLibraryLinks(value);
  validateReadingBookmarks(value);
  validateListenedChapters(value);
  return value;
}

export function addWork(data: Journal, fields: Omit<Work, 'id'>): Journal {
  if (data.works.length >= 500) throw new Error('Journal has reached 500 works.');
  const title = fields.title.trim();
  if (
    !title ||
    title.length > 200 ||
    fields.creator.length > 200 ||
    fields.edition.length > 200 ||
    fields.note.length > 2000 ||
    !CATEGORIES.includes(fields.category) ||
    !WORK_STATUSES.includes(fields.status)
  )
    throw new Error('Invalid work details.');
  return { ...data, works: [...data.works, { ...fields, title, id: crypto.randomUUID() }] };
}

export function addWorkReversible(
  data: Journal,
  fields: Omit<Work, 'id'>,
): { data: Journal; added: Work } {
  const next = addWork(data, fields);
  return { data: next, added: { ...next.works.at(-1)! } };
}

export function undoWorkAdd(data: Journal, expected: Readonly<Work>): Journal {
  const id = expected.id;
  const current = data.works.find((work) => work.id === id);
  if (!current) return data;
  if (canonicalJournalRow(current) !== canonicalJournalRow(expected))
    throw new Error('This work changed after it was added. Nothing was removed.');
  if (
    data.edges.some((edge) => edge.from === id || edge.to === id) ||
    data.occurrences.some((row) => row.workId === id) ||
    (data.editions ?? []).some((row) => row.workId === id) ||
    (data.libraryLinks ?? []).some((row) => row.workId === id) ||
    (data.readingBookmarks ?? []).some((row) => row.workId === id) ||
    (data.listenedChapters ?? []).some((row) => row.workId === id)
  )
    throw new Error('Work has dependent records.');
  return { ...data, works: data.works.filter((work) => work.id !== id) };
}

function assertValidOccurrence(
  data: Journal,
  input: Omit<ManualOccurrence, 'id' | 'provenance'>,
): void {
  const date = new Date(input.date + 'T00:00:00Z');
  if (
    !data.works.some((work) => work.id === input.workId) ||
    (input.editionId !== undefined &&
      !(data.editions ?? []).some(
        (edition) => edition.id === input.editionId && edition.workId === input.workId,
      )) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(input.date) ||
    !Number.isFinite(date.getTime()) ||
    date.toISOString().slice(0, 10) !== input.date ||
    !Number.isInteger(input.minutes) ||
    input.minutes < 0 ||
    input.minutes > 1440 ||
    typeof input.completed !== 'boolean'
  )
    throw new Error('Invalid session.');
}

export function addOccurrence(
  data: Journal,
  input: Omit<ManualOccurrence, 'id' | 'provenance'>,
): Journal {
  assertValidOccurrence(data, input);
  if (data.occurrences.length >= 5000) throw new Error('At most 5,000 manually reported sessions.');
  return {
    ...data,
    occurrences: [
      ...data.occurrences,
      { ...input, id: crypto.randomUUID(), provenance: 'self-reported' },
    ],
  };
}

export function linkWorks(data: Journal, from: string, to: string, relation: Relation): Journal {
  if (
    from === to ||
    !RELATIONS.includes(relation) ||
    !data.works.some((work) => work.id === from) ||
    !data.works.some((work) => work.id === to)
  )
    throw new Error('Choose two different existing works.');
  if (data.edges.some((edge) => edge.from === from && edge.to === to && edge.relation === relation))
    return data;
  if (data.edges.length >= 2000) throw new Error('At most 2,000 relationships.');
  return { ...data, edges: [...data.edges, { id: crypto.randomUUID(), from, to, relation }] };
}

export function linkWorksReversible(
  data: Journal,
  from: string,
  to: string,
  relation: Relation,
): { data: Journal; added?: string } {
  const duplicate = data.edges.some(
    (edge) => edge.from === from && edge.to === to && edge.relation === relation,
  );
  const next = linkWorks(data, from, to, relation);
  return { data: next, ...(duplicate ? {} : { added: next.edges.at(-1)!.id }) };
}

export interface ReviewedRelationship {
  from: JournalWorkIdentity;
  to: JournalWorkIdentity;
  relation: Relation;
}

export class RelationshipTargetChanged extends Error {
  constructor() {
    super('A work in this relationship changed. Review the current works before linking.');
  }
}

/** Capture the displayed identities and the relationship selected at the actual Link gesture. */
export function reviewRelationship(
  data: Journal,
  fromId: string,
  toId: string,
  relation: Relation,
): ReviewedRelationship {
  const from = data.works.find((row) => row.id === fromId);
  const to = data.works.find((row) => row.id === toId);
  if (!from || !to) throw new RelationshipTargetChanged();
  if (fromId === toId || !RELATIONS.includes(relation))
    throw new Error('Choose two different existing works and a relationship.');
  return { from: workIdentitySnapshot(from), to: workIdentitySnapshot(to), relation };
}

function relationshipTargetsMatch(data: Journal, review: ReviewedRelationship): boolean {
  return workIdentityMatches(data, review.from) && workIdentityMatches(data, review.to);
}

/** Call within changeJournal, so other options tabs cannot race the endpoint review. */
export function linkReviewedRelationship(data: Journal, review: ReviewedRelationship) {
  if (!relationshipTargetsMatch(data, review)) throw new RelationshipTargetChanged();
  return linkWorksReversible(data, review.from.id, review.to.id, review.relation);
}

export function undoLinkWorks(data: Journal, id: string): Journal {
  if (!data.edges.some((edge) => edge.id === id)) return data;
  return { ...data, edges: data.edges.filter((edge) => edge.id !== id) };
}

export function deleteWork(data: Journal, id: string): Journal {
  return {
    ...data,
    works: data.works.filter((work) => work.id !== id),
    ...(data.editions
      ? { editions: data.editions.filter((edition) => edition.workId !== id) }
      : {}),
    ...(data.libraryLinks
      ? { libraryLinks: data.libraryLinks.filter((link) => link.workId !== id) }
      : {}),
    ...(data.readingBookmarks
      ? { readingBookmarks: data.readingBookmarks.filter((row) => row.workId !== id) }
      : {}),
    ...(data.listenedChapters
      ? { listenedChapters: data.listenedChapters.filter((row) => row.workId !== id) }
      : {}),
    occurrences: data.occurrences.filter((row) => row.workId !== id),
    edges: data.edges.filter((edge) => edge.from !== id && edge.to !== id),
  };
}

export function journalExport(data: Journal, includeActivity = false, includeNotes = false) {
  return {
    version: 1,
    provenance: 'manual-local-journal',
    works: data.works.map(({ note, ...work }) => (includeNotes ? { ...work, note } : work)),
    edges: data.edges,
    ...(data.editions ? { editions: data.editions } : {}),
    ...(includeActivity
      ? {
          occurrences: data.occurrences,
          ...(data.libraryLinks ? { libraryLinks: data.libraryLinks } : {}),
          ...(data.readingBookmarks ? { readingBookmarks: data.readingBookmarks } : {}),
          ...(data.listenedChapters ? { listenedChapters: data.listenedChapters } : {}),
        }
      : {}),
  };
}

export function journalJsonl(data: Journal, includeActivity = false, includeNotes = false): string {
  const exported = journalExport(data, includeActivity, includeNotes);
  return (
    [
      JSON.stringify({ type: 'manifest', version: 1, provenance: exported.provenance }),
      ...exported.works.map((work) => JSON.stringify({ type: 'work', ...work })),
      ...(exported.editions ?? []).map((edition) =>
        JSON.stringify({ type: 'edition', ...edition }),
      ),
      ...exported.edges.map((edge) => JSON.stringify({ type: 'relationship', ...edge })),
      ...(exported.libraryLinks ?? []).map((link) =>
        JSON.stringify({ type: 'library-link', ...link }),
      ),
      ...(exported.readingBookmarks ?? []).map((row) =>
        JSON.stringify({ type: 'reading-bookmark', ...row }),
      ),
      ...(exported.listenedChapters ?? []).map((row) =>
        JSON.stringify({ type: 'listened-chapter', ...row }),
      ),
      ...(exported.occurrences ?? []).map((row) => JSON.stringify({ type: 'occurrence', ...row })),
    ].join('\n') + '\n'
  );
}

const JOURNAL_CSV_COLUMNS = [
  'record_type',
  'id',
  'work_id',
  'title',
  'category',
  'creator',
  'status',
  'note',
  'edition_id',
  'label',
  'format',
  'isbn',
  'relation',
  'from',
  'to',
  'date',
  'minutes',
  'completed',
  'provenance',
  'unit',
  'position',
  'total',
  'chapter',
  'evidence',
  'key',
  'kind',
] as const;

function journalCsvCell(value: string | number | boolean | undefined): string {
  if (value === undefined) return '';
  let text = String(value);
  if (typeof value === 'string' && /^\s*[=+\-@]|^[\t\r\n]/.test(text)) text = "'" + text;
  return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
}

function journalCsvRow(values: Record<string, string | number | boolean | undefined>): string {
  return JOURNAL_CSV_COLUMNS.map((column) => journalCsvCell(values[column])).join(',') + '\r\n';
}

/** Selective local CSV export with formula-injection guards and optional private activity. */
export function journalCsv(data: Journal, includeActivity = false, includeNotes = false): string {
  const exported = journalExport(data, includeActivity, includeNotes);
  const rows: string[] = [JOURNAL_CSV_COLUMNS.join(',') + '\r\n'];
  for (const work of exported.works) {
    rows.push(
      journalCsvRow({
        record_type: 'work',
        id: work.id,
        title: work.title,
        category: work.category,
        creator: work.creator,
        status: work.status,
        note: includeNotes ? ((work as { note?: string }).note ?? '') : '',
      }),
    );
  }
  for (const edition of exported.editions ?? []) {
    rows.push(
      journalCsvRow({
        record_type: 'edition',
        id: edition.id,
        work_id: edition.workId,
        label: edition.label,
        format: edition.format,
        isbn: edition.isbn,
      }),
    );
  }
  for (const edge of exported.edges) {
    rows.push(
      journalCsvRow({
        record_type: 'relationship',
        id: edge.id,
        relation: edge.relation,
        from: edge.from,
        to: edge.to,
      }),
    );
  }
  if (includeActivity) {
    for (const link of exported.libraryLinks ?? []) {
      rows.push(
        journalCsvRow({
          record_type: 'library-link',
          work_id: link.workId,
          edition_id: link.editionId,
          key: link.key,
          kind: link.kind,
        }),
      );
    }
    for (const bookmark of exported.readingBookmarks ?? []) {
      rows.push(
        journalCsvRow({
          record_type: 'reading-bookmark',
          id: bookmark.id,
          work_id: bookmark.workId,
          edition_id: bookmark.editionId,
          unit: bookmark.unit,
          position: bookmark.position,
          total: bookmark.total,
        }),
      );
    }
    for (const chapter of exported.listenedChapters ?? []) {
      rows.push(
        journalCsvRow({
          record_type: 'listened-chapter',
          id: chapter.id,
          work_id: chapter.workId,
          edition_id: chapter.editionId,
          chapter: chapter.chapter,
          evidence: chapter.evidence,
        }),
      );
    }
    for (const occurrence of exported.occurrences ?? []) {
      rows.push(
        journalCsvRow({
          record_type: 'occurrence',
          id: occurrence.id,
          work_id: occurrence.workId,
          edition_id: occurrence.editionId,
          date: occurrence.date,
          minutes: occurrence.minutes,
          completed: occurrence.completed ? 1 : 0,
          provenance: occurrence.provenance,
        }),
      );
    }
  }
  return rows.join('');
}

/** Keep readable exports and always stay within the independent restore-file budget. */
export function journalJson(data: Journal, includeActivity = false, includeNotes = false): string {
  const snapshot = journalExport(data, includeActivity, includeNotes);
  const pretty = JSON.stringify(snapshot, null, 2);
  return new TextEncoder().encode(pretty).length <= JOURNAL_ARCHIVE_LIMIT_BYTES
    ? pretty
    : JSON.stringify(snapshot);
}

export async function readJournal(): Promise<Journal> {
  return journal(await get(JOURNAL_KEY));
}
export async function changeJournal(edit: (data: Journal) => Journal): Promise<void> {
  await update(JOURNAL_KEY, (raw) => {
    const next = edit(journal(raw));
    if (new TextEncoder().encode(JSON.stringify(next)).length > JOURNAL_STORAGE_LIMIT_BYTES)
      throw new Error('Journal storage limit reached; export and delete old records.');
    return next;
  });
}

export const EDITION_FORMATS = ['print', 'ebook', 'audiobook', 'pdf', 'other'] as const;

function validateEditions(data: Journal): void {
  if (data.editions !== undefined) {
    if (!Array.isArray(data.editions) || data.editions.length > 1000)
      throw new Error('Invalid edition data.');
    const ids = new Set<string>();
    const isbns = new Set<string>();
    for (const edition of data.editions) {
      if (
        !edition ||
        typeof edition.id !== 'string' ||
        !edition.id ||
        ids.has(edition.id) ||
        !data.works.some((work) => work.id === edition.workId && work.category === 'book') ||
        typeof edition.label !== 'string' ||
        !edition.label.trim() ||
        edition.label.length > 200 ||
        !EDITION_FORMATS.includes(edition.format) ||
        (edition.isbn !== undefined &&
          (typeof edition.isbn !== 'string' ||
            canonicalIsbn(edition.isbn) !== edition.isbn ||
            isbns.has(edition.isbn)))
      )
        throw new Error('Invalid or conflicting edition data.');
      ids.add(edition.id);
      if (edition.isbn) isbns.add(edition.isbn);
    }
  }
  if (
    data.occurrences.some(
      (row) =>
        row.editionId !== undefined &&
        !(data.editions ?? []).some(
          (edition) => edition.id === row.editionId && edition.workId === row.workId,
        ),
    )
  )
    throw new Error('Invalid session edition reference.');
}

export function saveEdition(
  data: Journal,
  input: Omit<WorkEdition, 'id' | 'isbn'> & { isbn?: string },
  id?: string,
): Journal {
  validateEditions(data);
  const rows = data.editions ?? [];
  const previous = id ? rows.find((row) => row.id === id) : undefined;
  if (id && (!previous || previous.workId !== input.workId))
    throw new Error('Edition no longer exists or belongs to another work.');
  const isbn = input.isbn?.trim() ? canonicalIsbn(input.isbn) : undefined;
  if (input.isbn?.trim() && !isbn) throw new Error('Invalid ISBN checksum or format.');
  const row: WorkEdition = {
    id: id ?? crypto.randomUUID(),
    workId: input.workId,
    label: input.label.trim(),
    format: input.format,
    ...(isbn ? { isbn } : {}),
  };
  // Once a session references an edition, its format and ISBN cannot be repurposed.
  if (
    previous &&
    (data.occurrences.some((item) => item.editionId === previous.id) ||
      data.libraryLinks?.some((item) => item.editionId === previous.id) ||
      data.readingBookmarks?.some((item) => item.editionId === previous.id) ||
      data.listenedChapters?.some((item) => item.editionId === previous.id)) &&
    (previous.isbn !== row.isbn || previous.format !== row.format)
  )
    throw new Error(
      'Existing sessions, bookmarks, listened chapters or Library links reference this edition. Create a separate edition instead.',
    );
  const next = {
    ...data,
    editions: previous ? rows.map((item) => (item.id === row.id ? row : item)) : [...rows, row],
  };
  validateEditions(next);
  return next;
}

/** The storage boundary takes plain fields, never a component's reactive object. */
export function editionSnapshot(row: Readonly<WorkEdition>): WorkEdition {
  return {
    id: row.id,
    workId: row.workId,
    label: row.label,
    format: row.format,
    ...(row.isbn !== undefined ? { isbn: row.isbn } : {}),
  };
}

function sameEdition(a: Readonly<WorkEdition>, b: Readonly<WorkEdition>): boolean {
  return (
    a.id === b.id &&
    a.workId === b.workId &&
    a.label === b.label &&
    a.format === b.format &&
    a.isbn === b.isbn
  );
}

export interface EditionEdit {
  previous: WorkEdition;
  written: WorkEdition;
}

export function saveEditionReversible(
  data: Journal,
  fields: Omit<WorkEdition, 'id'>,
  viewed?: Readonly<WorkEdition>,
): { data: Journal; edit?: EditionEdit } {
  validateEditions(data);
  if (!viewed) return { data: saveEdition(data, fields) };
  const previous = data.editions?.find((row) => row.id === viewed.id);
  if (!previous || previous.workId !== fields.workId || !sameEdition(previous, viewed))
    throw new Error('This edition changed elsewhere. Review the current edition before saving.');
  const next = saveEdition(data, fields, previous.id);
  const written = next.editions!.find((row) => row.id === previous.id)!;
  if (sameEdition(previous, written)) return { data };
  return {
    data: next,
    edit: { previous: editionSnapshot(previous), written: editionSnapshot(written) },
  };
}

export function undoEditionSave(data: Journal, edit: Readonly<EditionEdit>): Journal {
  validateEditions(data);
  const current = data.editions?.find((row) => row.id === edit.written.id);
  if (!current || !sameEdition(current, edit.written))
    throw new Error('This edition changed after your edit. Nothing was undone.');
  const previous = editionSnapshot(edit.previous);
  if (current.id !== previous.id || current.workId !== previous.workId)
    throw new Error('The original edition no longer matches this work.');
  // Apply the same live dependent-record guard as a normal Save. A newly linked session,
  // bookmark or identity must not have its ISBN or format silently repurposed by Undo.
  return saveEdition(data, previous, current.id);
}

function assertEditionUnreferenced(data: Journal, id: string): void {
  if (
    data.occurrences.some((row) => row.editionId === id) ||
    data.libraryLinks?.some((link) => link.editionId === id) ||
    data.readingBookmarks?.some((row) => row.editionId === id) ||
    data.listenedChapters?.some((row) => row.editionId === id)
  )
    throw new Error(
      'Unlink associated Library identities and remove associated sessions, bookmarks and listened chapters before deleting this edition.',
    );
}

export function removeEdition(data: Journal, id: string): Journal {
  assertEditionUnreferenced(data, id);
  return { ...data, editions: (data.editions ?? []).filter((row) => row.id !== id) };
}

export interface RemovedEdition {
  edition: WorkEdition;
  index: number;
}

export function removeEditionReversible(
  data: Journal,
  id: string,
  viewed?: Readonly<WorkEdition>,
): { data: Journal; removed?: RemovedEdition } {
  const index = (data.editions ?? []).findIndex((row) => row.id === id);
  const current = data.editions?.[index];
  if (viewed && (!current || !sameEdition(current, viewed)))
    throw new Error('This edition changed elsewhere. Review it before removing.');
  if (!current) return { data };
  assertEditionUnreferenced(data, id);
  const edition = editionSnapshot(current);
  return {
    data: { ...data, editions: (data.editions ?? []).filter((row) => row.id !== id) },
    removed: { edition, index },
  };
}

export function restoreEdition(data: Journal, removed: RemovedEdition): Journal {
  const edition = editionSnapshot(removed.edition);
  const { index } = removed;
  if ((data.editions ?? []).some((row) => row.id === edition.id))
    throw new Error('Edition already exists.');
  if (!data.works.some((work) => work.id === edition.workId && work.category === 'book'))
    throw new Error('Edition work no longer exists.');
  const next = {
    ...data,
    editions: reinsertRows(data.editions ?? [], [{ row: edition, index }]),
  };
  validateEditions(next);
  return next;
}

export function compatibleWork(kind: MediaKind, category: Category): boolean {
  if (kind === 'movie') return category === 'film';
  if (kind === 'show' || kind === 'anime') return category === 'series';
  return (kind === 'manga' || kind === 'novel') && category === 'book';
}

function validateLibraryLinks(data: Journal): void {
  const links = data.libraryLinks;
  if (links === undefined) return;
  if (!Array.isArray(links) || links.length > 2000) throw new Error('Invalid Library links.');
  const keys = new Set<string>();
  for (const link of links) {
    if (
      !link ||
      typeof link.key !== 'string' ||
      !link.key ||
      link.key.length > 4096 ||
      keys.has(link.key) ||
      !data.works.some(
        (work) => work.id === link.workId && compatibleWork(link.kind, work.category),
      ) ||
      (link.editionId !== undefined &&
        !(data.editions ?? []).some(
          (edition) => edition.id === link.editionId && edition.workId === link.workId,
        ))
    )
      throw new Error('Invalid or conflicting Library link.');
    keys.add(link.key);
  }
}

export function linkLibraryWork(data: Journal, link: LibraryWorkLink): Journal {
  validateLibraryLinks(data);
  const next = {
    ...data,
    libraryLinks: [...(data.libraryLinks ?? []).filter((row) => row.key !== link.key), { ...link }],
  };
  validateLibraryLinks(next);
  return next;
}

export function unlinkLibraryWork(data: Journal, key: string): Journal {
  validateLibraryLinks(data);
  return { ...data, libraryLinks: (data.libraryLinks ?? []).filter((row) => row.key !== key) };
}

export interface RemovedLibraryLink {
  link: LibraryWorkLink;
  index: number;
}

export function removeLibraryLink(
  data: Journal,
  key: string,
): { data: Journal; removed?: RemovedLibraryLink } {
  validateLibraryLinks(data);
  const rows = data.libraryLinks ?? [];
  const index = rows.findIndex((row) => row.key === key);
  if (index < 0) return { data };
  const link = rows[index]!;
  return {
    data: { ...data, libraryLinks: rows.filter((row) => row.key !== key) },
    removed: { link, index },
  };
}

export function restoreLibraryLink(data: Journal, removed: RemovedLibraryLink): Journal {
  validateLibraryLinks(data);
  if ((data.libraryLinks ?? []).some((row) => row.key === removed.link.key))
    throw new Error('Library link already exists.');
  const next = {
    ...data,
    libraryLinks: reinsertRows(data.libraryLinks ?? [], [
      { row: removed.link, index: removed.index },
    ]),
  };
  validateLibraryLinks(next);
  return next;
}

export function saveLibraryLinkReversible(
  data: Journal,
  link: LibraryWorkLink,
): { data: Journal; previous?: RemovedLibraryLink } {
  validateLibraryLinks(data);
  const rows = data.libraryLinks ?? [];
  const index = rows.findIndex((row) => row.key === link.key);
  const previous = index >= 0 ? { link: rows[index]!, index } : undefined;
  return { data: linkLibraryWork(data, link), previous };
}

export function undoLibraryLinkSave(data: Journal, removed: RemovedLibraryLink): Journal {
  validateLibraryLinks(data);
  if (!(data.libraryLinks ?? []).some((row) => row.key === removed.link.key))
    throw new Error('Library link no longer exists.');
  const next = {
    ...data,
    libraryLinks: reinsertRows(
      (data.libraryLinks ?? []).filter((row) => row.key !== removed.link.key),
      [{ row: removed.link, index: removed.index }],
    ),
  };
  validateLibraryLinks(next);
  return next;
}

export interface ReviewedLibraryTarget {
  link: LibraryWorkLink;
  target: ReviewedSessionTarget;
}

export interface ReviewedLibraryLink {
  key: string;
  current: ReviewedLibraryTarget | null;
}

export interface LibraryLinkUndo {
  expected: ReviewedLibraryLink;
  previous: ReviewedLibraryTarget;
  index: number;
}

export class LibraryLinkChanged extends Error {
  constructor() {
    super('This link or its Journal target changed. Review the current work and edition.');
  }
}

/** A plain snapshot, including exact work/edition identity rather than just durable IDs. */
export function reviewLibraryTarget(
  data: Journal,
  link: LibraryWorkLink,
): ReviewedLibraryTarget | undefined {
  const work = data.works.find((row) => row.id === link.workId);
  const edition = data.editions?.find(
    (row) => row.id === link.editionId && row.workId === link.workId,
  );
  if (!work || !compatibleWork(link.kind, work.category) || (link.editionId && !edition))
    return undefined;
  const { key, kind, workId, editionId } = link;
  return {
    link: { key, kind, workId, ...(editionId ? { editionId } : {}) },
    target: {
      work: workIdentitySnapshot(work),
      edition: edition ? editionSnapshot(edition) : null,
    },
  };
}

export function reviewLibraryLink(data: Journal, key: string): ReviewedLibraryLink {
  const row = data.libraryLinks?.find((link) => link.key === key);
  const current = row && reviewLibraryTarget(data, row);
  if (row && !current) throw new LibraryLinkChanged();
  return { key, current: current ?? null };
}

function sameLibraryLink(a: LibraryWorkLink, b: LibraryWorkLink): boolean {
  return (
    a.key === b.key && a.kind === b.kind && a.workId === b.workId && a.editionId === b.editionId
  );
}

export function libraryTargetMatches(
  data: Journal,
  { link, target }: ReviewedLibraryTarget,
): boolean {
  return (
    link.workId === target.work.id &&
    link.editionId === target.edition?.id &&
    compatibleWork(link.kind, target.work.category) &&
    sessionTargetMatches(data, target)
  );
}

export function libraryLinkReviewMatches(data: Journal, reviewed: ReviewedLibraryLink): boolean {
  const row = data.libraryLinks?.find((link) => link.key === reviewed.key);
  return reviewed.current
    ? !!row &&
        sameLibraryLink(row, reviewed.current.link) &&
        libraryTargetMatches(data, reviewed.current)
    : !row;
}

/** Use within changeJournal: authorize the observed mapping and intended target together. */
export function changeReviewedLibraryLink(
  data: Journal,
  reviewed: ReviewedLibraryLink,
  desired: ReviewedLibraryTarget | null,
): { data: Journal; undo?: LibraryLinkUndo } {
  if (!libraryLinkReviewMatches(data, reviewed)) throw new LibraryLinkChanged();
  if (desired && (desired.link.key !== reviewed.key || !libraryTargetMatches(data, desired)))
    throw new LibraryLinkChanged();
  const previous = reviewed.current;
  if (desired && previous && sameLibraryLink(previous.link, desired.link)) return { data };
  const index = data.libraryLinks?.findIndex((row) => row.key === reviewed.key) ?? -1;
  return {
    data: desired ? linkLibraryWork(data, desired.link) : unlinkLibraryWork(data, reviewed.key),
    ...(previous && {
      undo: { expected: { key: reviewed.key, current: desired }, previous, index },
    }),
  };
}

/** Undo may only replace our exact saved mapping, or restore into the still-empty key we unlinked. */
export function undoReviewedLibraryLink(
  data: Journal,
  { expected, previous, index }: LibraryLinkUndo,
): Journal {
  if (!libraryLinkReviewMatches(data, expected) || !libraryTargetMatches(data, previous))
    throw new LibraryLinkChanged();
  if (expected.current) return undoLibraryLinkSave(data, { link: previous.link, index });
  return restoreLibraryLink(data, { link: previous.link, index });
}

export const BOOKMARK_UNITS = ['page', 'chapter', 'percent', 'seconds'] as const;

function validateReadingBookmarks(data: Journal): void {
  const rows = data.readingBookmarks;
  if (rows === undefined) return;
  if (!Array.isArray(rows) || rows.length > 1000) throw new Error('Invalid reading bookmarks.');
  const identities = new Set<string>();
  const ids = new Set<string>();
  for (const row of rows) {
    const edition = (data.editions ?? []).find(
      (item) => item.id === row?.editionId && item.workId === row?.workId,
    );
    if (
      !row ||
      !edition ||
      typeof row.id !== 'string' ||
      !row.id ||
      ids.has(row.id) ||
      !BOOKMARK_UNITS.includes(row.unit) ||
      (row.unit === 'seconds' && edition.format !== 'audiobook') ||
      (row.unit === 'page' && edition.format === 'audiobook') ||
      !Number.isFinite(row.position) ||
      row.position < (row.unit === 'page' ? 1 : 0) ||
      (row.unit !== 'chapter' && !Number.isSafeInteger(row.position)) ||
      row.position > (row.unit === 'percent' ? 100 : row.unit === 'seconds' ? 31536000 : 100000) ||
      (row.total !== undefined &&
        (!Number.isFinite(row.total) ||
          row.total <= 0 ||
          row.total < row.position ||
          row.total > (row.unit === 'percent' ? 100 : row.unit === 'seconds' ? 31536000 : 100000) ||
          (row.unit !== 'chapter' && !Number.isSafeInteger(row.total)))) ||
      !Number.isSafeInteger(row.updatedAt) ||
      row.updatedAt < 0
    )
      throw new Error('Invalid edition-specific reading bookmark.');
    const identity = JSON.stringify([row.editionId, row.unit]);
    if (identities.has(identity)) throw new Error('Conflicting reading bookmarks.');
    identities.add(identity);
    ids.add(row.id);
  }
}

export function saveReadingBookmark(
  data: Journal,
  fields: Omit<ReadingBookmark, 'id' | 'updatedAt'>,
  now = Date.now(),
): Journal {
  validateReadingBookmarks(data);
  const rows = data.readingBookmarks ?? [];
  const previous = rows.find(
    (row) => row.editionId === fields.editionId && row.unit === fields.unit,
  );
  const next = {
    ...data,
    readingBookmarks: [
      ...rows.filter((row) => row.id !== previous?.id),
      { ...fields, id: previous?.id ?? crypto.randomUUID(), updatedAt: now },
    ],
  };
  validateReadingBookmarks(next);
  return next;
}

export function deleteReadingBookmark(data: Journal, id: string): Journal {
  return {
    ...data,
    readingBookmarks: (data.readingBookmarks ?? []).filter((row) => row.id !== id),
  };
}

export interface RemovedReadingBookmark {
  bookmark: ReadingBookmark;
  index: number;
}

export class BookmarkReviewChanged extends Error {
  constructor() {
    super('Bookmark changed in another tab. Review the current position before trying again.');
  }
}

export function readingBookmark(
  data: Journal,
  editionId: string,
  unit: ReadingBookmark['unit'],
): ReadingBookmark | undefined {
  return data.readingBookmarks?.find((row) => row.editionId === editionId && row.unit === unit);
}

export function sameReadingBookmark(
  current: ReadingBookmark | undefined,
  reviewed: ReadingBookmark | undefined,
): boolean {
  return (
    current === reviewed ||
    (!!current &&
      !!reviewed &&
      current.id === reviewed.id &&
      current.workId === reviewed.workId &&
      current.editionId === reviewed.editionId &&
      current.unit === reviewed.unit &&
      current.position === reviewed.position &&
      current.total === reviewed.total &&
      current.updatedAt === reviewed.updatedAt)
  );
}

export function removeReadingBookmark(
  data: Journal,
  id: string,
  reviewed?: ReadingBookmark,
): { data: Journal; removed?: RemovedReadingBookmark } {
  const rows = data.readingBookmarks ?? [];
  const index = rows.findIndex((row) => row.id === id);
  if (reviewed && !sameReadingBookmark(rows[index], reviewed)) throw new BookmarkReviewChanged();
  if (index < 0) return { data };
  const bookmark = rows[index]!;
  return {
    data: { ...data, readingBookmarks: rows.filter((row) => row.id !== id) },
    removed: { bookmark, index },
  };
}

export function restoreReadingBookmark(data: Journal, removed: RemovedReadingBookmark): Journal {
  const { bookmark, index } = removed;
  if ((data.readingBookmarks ?? []).some((row) => row.id === bookmark.id))
    throw new Error('Bookmark already exists.');
  const next = {
    ...data,
    readingBookmarks: reinsertRows(data.readingBookmarks ?? [], [{ row: bookmark, index }]),
  };
  validateReadingBookmarks(next);
  return next;
}

export interface ReadingBookmarkChange {
  written: ReadingBookmark;
  previous?: RemovedReadingBookmark;
}

export function saveReadingBookmarkReversible(
  data: Journal,
  fields: Omit<ReadingBookmark, 'id' | 'updatedAt'>,
  now = Date.now(),
  review?: { expected: ReadingBookmark | undefined },
): { data: Journal; change: ReadingBookmarkChange } {
  validateReadingBookmarks(data);
  const rows = data.readingBookmarks ?? [];
  const index = rows.findIndex(
    (row) => row.editionId === fields.editionId && row.unit === fields.unit,
  );
  if (review && !sameReadingBookmark(rows[index], review.expected))
    throw new BookmarkReviewChanged();
  const next = saveReadingBookmark(data, fields, now);
  return {
    data: next,
    change: {
      written: next.readingBookmarks!.at(-1)!,
      ...(index >= 0 ? { previous: { bookmark: rows[index]!, index } } : {}),
    },
  };
}

/** Undo owns only the records actually written by that operation, never a newer version. */
export function undoReadingBookmarkChanges(
  data: Journal,
  changes: readonly ReadingBookmarkChange[],
): Journal {
  validateReadingBookmarks(data);
  const current = changes.map(({ written }) =>
    readingBookmark(data, written.editionId, written.unit),
  );
  if (changes.every((change, i) => !change.previous && !current[i])) return data;
  if (changes.some(({ written }, i) => !sameReadingBookmark(current[i], written)))
    throw new BookmarkReviewChanged();
  const writtenIds = new Set(changes.map(({ written }) => written.id));
  const rows = (data.readingBookmarks ?? []).filter((row) => !writtenIds.has(row.id));
  const previous = changes.flatMap(({ previous }) =>
    previous ? [{ row: previous.bookmark, index: previous.index }] : [],
  );
  const next = { ...data, readingBookmarks: reinsertRows(rows, previous) };
  validateReadingBookmarks(next);
  return next;
}
export const LISTENED_CHAPTER_EVIDENCE = ['user-confirmed', 'observed'] as const;

function validateListenedChapters(data: Journal): void {
  const rows = data.listenedChapters;
  if (rows === undefined) return;
  if (!Array.isArray(rows) || rows.length > 5000) throw new Error('Invalid listened chapters.');
  const ids = new Set<string>();
  const chapters = new Set<string>();
  for (const row of rows) {
    const edition = (data.editions ?? []).find(
      (item) => item.id === row?.editionId && item.workId === row?.workId,
    );
    if (
      !row ||
      !edition ||
      edition.format !== 'audiobook' ||
      typeof row.id !== 'string' ||
      !row.id ||
      ids.has(row.id) ||
      typeof row.chapter !== 'number' ||
      !Number.isFinite(row.chapter) ||
      row.chapter <= 0 ||
      row.chapter > 100000 ||
      !LISTENED_CHAPTER_EVIDENCE.includes(row.evidence) ||
      !Number.isSafeInteger(row.updatedAt) ||
      row.updatedAt < 0
    )
      throw new Error('Invalid listened chapter.');
    const identity = JSON.stringify([row.editionId, row.chapter]);
    if (chapters.has(identity)) throw new Error('Conflicting listened chapters.');
    ids.add(row.id);
    chapters.add(identity);
  }
}

export function deleteListenedChapter(data: Journal, id: string): Journal {
  return {
    ...data,
    listenedChapters: (data.listenedChapters ?? []).filter((row) => row.id !== id),
  };
}

export interface RemovedListenedChapter {
  chapter: ListenedChapter;
  index: number;
}

export function listenedChapterSnapshot(row: Readonly<ListenedChapter>): ListenedChapter {
  const { id, workId, editionId, chapter, evidence, updatedAt } = row;
  return { id, workId, editionId, chapter, evidence, updatedAt };
}

export function sameListenedChapter(
  current: Readonly<ListenedChapter> | undefined,
  expected: Readonly<ListenedChapter>,
): boolean {
  return (
    current !== undefined &&
    current.id === expected.id &&
    current.workId === expected.workId &&
    current.editionId === expected.editionId &&
    current.chapter === expected.chapter &&
    current.evidence === expected.evidence &&
    current.updatedAt === expected.updatedAt
  );
}

export class ListenedChapterReviewChanged extends Error {
  constructor() {
    super('This listened chapter changed elsewhere. Review it before removing.');
  }
}

export function removeListenedChapter(
  data: Journal,
  id: string,
  expected?: Readonly<ListenedChapter>,
): { data: Journal; removed?: RemovedListenedChapter } {
  const rows = data.listenedChapters ?? [];
  const index = rows.findIndex((row) => row.id === id);
  const current = rows[index];
  if (expected && !sameListenedChapter(current, expected)) throw new ListenedChapterReviewChanged();
  if (!current) return { data };
  return {
    data: { ...data, listenedChapters: rows.filter((row) => row.id !== id) },
    removed: { chapter: listenedChapterSnapshot(current), index },
  };
}

export function restoreListenedChapter(data: Journal, removed: RemovedListenedChapter): Journal {
  const chapter = listenedChapterSnapshot(removed.chapter);
  if (
    (data.listenedChapters ?? []).some(
      (row) =>
        row.id === chapter.id ||
        (row.editionId === chapter.editionId && row.chapter === chapter.chapter),
    )
  )
    throw new Error('A listened chapter already exists at this position. Nothing was restored.');
  const next = {
    ...data,
    listenedChapters: reinsertRows(data.listenedChapters ?? [], [
      { row: chapter, index: removed.index },
    ]),
  };
  validateListenedChapters(next);
  return next;
}

export interface BulkOccurrenceInput {
  date: string;
  minutes: number;
  completed: boolean;
  editionId?: string;
}

export interface BulkOccurrencePreview {
  valid: BulkOccurrenceInput[];
  invalid: { index: number; reason: string }[];
}

export function previewBulkOccurrences(
  data: Journal,
  workId: string,
  inputs: BulkOccurrenceInput[],
): BulkOccurrencePreview {
  const valid: BulkOccurrenceInput[] = [];
  const invalid: { index: number; reason: string }[] = [];
  if (!data.works.some((work) => work.id === workId)) {
    inputs.forEach((_, index) => invalid.push({ index, reason: 'Unknown work.' }));
    return { valid, invalid };
  }
  inputs.forEach((input, index) => {
    const date = new Date(input.date + 'T00:00:00Z');
    if (
      input.editionId !== undefined &&
      !(data.editions ?? []).some(
        (edition) => edition.id === input.editionId && edition.workId === workId,
      )
    ) {
      invalid.push({ index, reason: 'Unknown edition.' });
      return;
    }
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(input.date) ||
      !Number.isFinite(date.getTime()) ||
      date.toISOString().slice(0, 10) !== input.date
    ) {
      invalid.push({ index, reason: 'Invalid date.' });
      return;
    }
    if (!Number.isInteger(input.minutes) || input.minutes < 0 || input.minutes > 1440) {
      invalid.push({ index, reason: 'Invalid minutes.' });
      return;
    }
    if (typeof input.completed !== 'boolean') {
      invalid.push({ index, reason: 'Invalid completion flag.' });
      return;
    }
    if (data.occurrences.length + valid.length >= 5000) {
      invalid.push({ index, reason: 'At most 5,000 manually reported sessions.' });
      return;
    }
    valid.push(input);
  });
  return { valid, invalid };
}

type JournalWorkIdentity = Pick<Work, 'id' | 'title' | 'creator' | 'category' | 'edition'>;

export interface ReviewedSessionTarget {
  work: JournalWorkIdentity;
  edition: WorkEdition | null;
}

export interface ReviewedBulkOccurrences extends BulkOccurrencePreview, ReviewedSessionTarget {
  text: string;
}

function workIdentitySnapshot({
  id,
  title,
  creator,
  category,
  edition,
}: Work): JournalWorkIdentity {
  return { id, title, creator, category, edition };
}

function workIdentityMatches(data: Journal, work: JournalWorkIdentity): boolean {
  const current = data.works.find((row) => row.id === work.id);
  return (
    current !== undefined &&
    current.title === work.title &&
    current.creator === work.creator &&
    current.category === work.category &&
    current.edition === work.edition
  );
}

function sessionTargetMatches(data: Journal, { work, edition }: ReviewedSessionTarget): boolean {
  return (
    workIdentityMatches(data, work) &&
    (!edition || (data.editions ?? []).some((row) => sameEdition(row, edition)))
  );
}

export interface ReviewedProgressTarget extends ReviewedSessionTarget {
  edition: WorkEdition;
}

export class ProgressTargetChanged extends Error {
  constructor() {
    super('The work or edition changed. Review the current edition before saving progress.');
  }
}

/** Capture the edition displayed at the gesture, before a storage refresh can pick a fallback. */
export function reviewProgressTarget(
  data: Journal,
  workId: string,
  editionId: string,
): ReviewedProgressTarget | undefined {
  const work = data.works.find((row) => row.id === workId);
  const edition = data.editions?.find((row) => row.id === editionId && row.workId === workId);
  if (work && edition)
    return { work: workIdentitySnapshot(work), edition: editionSnapshot(edition) };
}

/** Use inside the Journal lock, not as an asynchronous preflight. */
export function requireReviewedProgressTarget(data: Journal, target: ReviewedProgressTarget): void {
  if (!sessionTargetMatches(data, target)) throw new ProgressTargetChanged();
}

export function reviewBulkOccurrenceText(
  data: Journal,
  workId: string,
  editionId: string,
  text: string,
): ReviewedBulkOccurrences {
  const work = data.works.find((row) => row.id === workId);
  if (!work) throw new Error('Choose an existing work before previewing.');
  const edition = (data.editions ?? []).find(
    (row) => row.id === editionId && row.workId === workId,
  );
  if (editionId && !edition) throw new Error('Choose an existing edition before previewing.');
  const parsed: BulkOccurrenceInput[] = [];
  const indexes: number[] = [];
  const errors: BulkOccurrencePreview['invalid'] = [];
  text.split(/\r?\n/).forEach((line, index) => {
    if (!line.trim()) return;
    const fields = line.split(',').map((value) => value.trim());
    const [date, minutes, complete] = fields;
    if (fields.length !== 3) {
      errors.push({ index, reason: 'Use exactly three fields: date, minutes, completed.' });
    } else if (!/^\d+$/.test(minutes!)) {
      errors.push({ index, reason: 'Invalid minutes.' });
    } else if (!['true', 'false', '1', '0'].includes(complete!)) {
      errors.push({ index, reason: 'Completed must be true, false, 1 or 0.' });
    } else {
      indexes.push(index);
      parsed.push({
        date: date!,
        minutes: Number(minutes),
        completed: complete === 'true' || complete === '1',
        ...(edition ? { editionId: edition.id } : {}),
      });
    }
  });
  const preview = previewBulkOccurrences(data, workId, parsed);
  return {
    text,
    work: workIdentitySnapshot(work),
    edition: edition ? editionSnapshot(edition) : null,
    valid: preview.valid,
    invalid: [
      ...errors,
      ...preview.invalid.map((entry) => ({ ...entry, index: indexes[entry.index]! })),
    ].sort((left, right) => left.index - right.index),
  };
}

/** Call within the Journal write lock; another options tab may have changed the reviewed target. */
export function commitReviewedBulkOccurrences(data: Journal, review: ReviewedBulkOccurrences) {
  if (!sessionTargetMatches(data, review))
    throw new Error('The reviewed work or edition changed. Preview again before committing.');
  if (!review.valid.length || review.invalid.length)
    throw new Error('Preview valid session lines before committing.');
  return addOccurrencesBulkReversible(data, review.work.id, review.valid);
}

export function addOccurrencesBulkReversible(
  data: Journal,
  workId: string,
  inputs: BulkOccurrenceInput[],
): { data: Journal; added: string[] } {
  const preview = previewBulkOccurrences(data, workId, inputs);
  if (preview.invalid.length) throw new Error(preview.invalid[0]!.reason);
  let next = data;
  const added: string[] = [];
  for (const input of preview.valid) {
    next = addOccurrence(next, {
      workId,
      date: input.date,
      minutes: input.minutes,
      completed: input.completed,
      ...(input.editionId ? { editionId: input.editionId } : {}),
    });
    added.push(next.occurrences.at(-1)!.id);
  }
  return { data: next, added };
}

export function addOccurrencesBulk(
  data: Journal,
  workId: string,
  inputs: BulkOccurrenceInput[],
): Journal {
  return addOccurrencesBulkReversible(data, workId, inputs).data;
}

export function undoBulkOccurrences(data: Journal, ids: string[]): Journal {
  const set = new Set(ids);
  if (!set.size) return data;
  return { ...data, occurrences: data.occurrences.filter((row) => !set.has(row.id)) };
}

export function addOccurrenceReversible(
  data: Journal,
  input: Omit<ManualOccurrence, 'id' | 'provenance'>,
): { data: Journal; added: string } {
  const next = addOccurrence(data, input);
  return { data: next, added: next.occurrences.at(-1)!.id };
}

export interface ReviewedSingleOccurrence extends ReviewedSessionTarget {
  input: Omit<ManualOccurrence, 'id' | 'provenance'>;
}

export class SessionTargetChanged extends Error {
  constructor() {
    super('This session’s work or edition changed. Review the current target before logging.');
  }
}

/** Take plain copies of everything shown at the submit gesture, not inside the write callback. */
export function reviewSingleOccurrence(
  data: Journal,
  { workId, date, minutes, completed, editionId }: ReviewedSingleOccurrence['input'],
): ReviewedSingleOccurrence {
  const work = data.works.find((row) => row.id === workId);
  const edition = editionId
    ? (data.editions ?? []).find((row) => row.id === editionId && row.workId === workId)
    : undefined;
  if (!work || (editionId && !edition)) throw new SessionTargetChanged();
  const input = { workId, date, minutes, completed, ...(edition ? { editionId: edition.id } : {}) };
  assertValidOccurrence(data, input);
  return {
    input,
    work: workIdentitySnapshot(work),
    edition: edition ? editionSnapshot(edition) : null,
  };
}

/** Call within changeJournal so a later target revision cannot be accepted with older intent. */
export function addReviewedSingleOccurrence(data: Journal, review: ReviewedSingleOccurrence) {
  if (!sessionTargetMatches(data, review)) throw new SessionTargetChanged();
  return addOccurrenceReversible(data, review.input);
}

export function undoOccurrenceAdd(data: Journal, id: string): Journal {
  if (!data.occurrences.some((row) => row.id === id)) return data;
  return { ...data, occurrences: data.occurrences.filter((row) => row.id !== id) };
}

export function sessionSnapshot(row: Readonly<ManualOccurrence>): ManualOccurrence {
  return {
    id: row.id,
    workId: row.workId,
    ...(row.editionId !== undefined ? { editionId: row.editionId } : {}),
    date: row.date,
    minutes: row.minutes,
    completed: row.completed,
    provenance: row.provenance,
  };
}

function sessionEditionIdentity(data: Journal, row: ManualOccurrence): string | undefined {
  const linked = data.editions?.find(
    (item) => item.id === row.editionId && item.workId === row.workId,
  );
  // Renaming an edition is harmless; changing either its medium or ISBN changes its identity.
  return linked ? JSON.stringify([linked.id, linked.format, linked.isbn ?? null]) : undefined;
}

export interface RemovedOccurrence {
  occurrence: ManualOccurrence;
  index: number;
  editionIdentity?: string;
}

export function removeOccurrence(
  data: Journal,
  id: string,
  viewed?: Readonly<ManualOccurrence>,
): { data: Journal; removed?: RemovedOccurrence } {
  const index = data.occurrences.findIndex((row) => row.id === id);
  const current = data.occurrences[index];
  if (viewed && (!current || canonicalJournalRow(current) !== canonicalJournalRow(viewed)))
    throw new Error('This session changed elsewhere. Review it before removing.');
  if (!current) return { data };
  const occurrence = sessionSnapshot(current);
  const editionIdentity = sessionEditionIdentity(data, occurrence);
  return {
    data: { ...data, occurrences: data.occurrences.filter((row) => row.id !== id) },
    removed: { occurrence, index, ...(editionIdentity !== undefined ? { editionIdentity } : {}) },
  };
}

export function restoreOccurrence(data: Journal, removed: RemovedOccurrence): Journal {
  const occurrence = sessionSnapshot(removed.occurrence);
  if (data.occurrences.some((row) => row.id === occurrence.id))
    throw new Error('This session already exists. Nothing was restored.');
  if (occurrence.editionId !== undefined) {
    const editionIdentity = sessionEditionIdentity(data, occurrence);
    if (!editionIdentity || removed.editionIdentity !== editionIdentity)
      throw new Error('This session’s edition changed or was removed. Nothing was restored.');
  }
  assertValidOccurrence(data, occurrence);
  if (occurrence.provenance !== 'self-reported') throw new Error('Invalid session.');
  if (data.occurrences.length >= 5000) throw new Error('At most 5,000 manually reported sessions.');
  return {
    ...data,
    occurrences: reinsertRows(data.occurrences, [{ row: occurrence, index: removed.index }]),
  };
}

interface IndexedRow<T> {
  row: T;
  index: number;
}

export interface RemovedWork {
  work: Work;
  workIndex: number;
  editions: IndexedRow<WorkEdition>[];
  libraryLinks: IndexedRow<LibraryWorkLink>[];
  readingBookmarks: IndexedRow<ReadingBookmark>[];
  listenedChapters: IndexedRow<ListenedChapter>[];
  occurrences: IndexedRow<ManualOccurrence>[];
  edges: IndexedRow<Edge>[];
}

export interface RemovedEdge {
  edge: Edge;
  index: number;
  peers: string;
}

function splitRows<T>(rows: T[] | undefined, keep: (row: T) => boolean) {
  const kept: T[] = [];
  const removed: IndexedRow<T>[] = [];
  (rows ?? []).forEach((row, index) => {
    if (keep(row)) kept.push(row);
    else removed.push({ row, index });
  });
  return { kept, removed };
}

function reinsertRows<T>(rows: T[], items: IndexedRow<T>[]): T[] {
  const next = [...rows];
  for (const item of [...items].sort((left, right) => left.index - right.index))
    next.splice(Math.min(Math.max(item.index, 0), next.length), 0, item.row);
  return next;
}

function collides<T>(
  current: T[] | undefined,
  removed: IndexedRow<T>[],
  key: (row: T) => string,
): boolean {
  const existing = new Set((current ?? []).map(key));
  return removed.some((item) => existing.has(key(item.row)));
}

export function removeWork(data: Journal, id: string): { data: Journal; removed?: RemovedWork } {
  const workIndex = data.works.findIndex((work) => work.id === id);
  if (workIndex < 0) return { data };
  const work = data.works[workIndex]!;
  const editions = splitRows(data.editions, (row) => row.workId !== id);
  const libraryLinks = splitRows(data.libraryLinks, (row) => row.workId !== id);
  const readingBookmarks = splitRows(data.readingBookmarks, (row) => row.workId !== id);
  const listenedChapters = splitRows(data.listenedChapters, (row) => row.workId !== id);
  const occurrences = splitRows(data.occurrences, (row) => row.workId !== id);
  const edges = splitRows(data.edges, (row) => row.from !== id && row.to !== id);
  const next: Journal = {
    ...data,
    works: data.works.filter((row) => row.id !== id),
    occurrences: occurrences.kept,
    edges: edges.kept,
    ...(data.editions ? { editions: editions.kept } : {}),
    ...(data.libraryLinks ? { libraryLinks: libraryLinks.kept } : {}),
    ...(data.readingBookmarks ? { readingBookmarks: readingBookmarks.kept } : {}),
    ...(data.listenedChapters ? { listenedChapters: listenedChapters.kept } : {}),
  };
  return {
    data: next,
    removed: {
      work,
      workIndex,
      editions: editions.removed,
      libraryLinks: libraryLinks.removed,
      readingBookmarks: readingBookmarks.removed,
      listenedChapters: listenedChapters.removed,
      occurrences: occurrences.removed,
      edges: edges.removed,
    },
  };
}

function canonicalJournalRow(row: object): string {
  // Journal records are JSON scalars. Ignore JSON property insertion order.
  return JSON.stringify(
    Object.fromEntries(Object.entries(row).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))),
  );
}

function workRemovalFingerprint(removed: RemovedWork): string {
  const rows = (items: readonly IndexedRow<object>[]) =>
    items.map(({ row }) => canonicalJournalRow(row)).sort();
  return JSON.stringify([
    canonicalJournalRow(removed.work),
    rows(removed.editions),
    rows(removed.libraryLinks),
    rows(removed.readingBookmarks),
    rows(removed.listenedChapters),
    rows(removed.occurrences),
    rows(removed.edges),
  ]);
}

export interface WorkRemovalReview {
  id: string;
  fingerprint: string;
}

/** Check the exact related data the user saw, not unrelated positions in the Journal. */
export function reviewWorkRemoval(data: Journal, id: string): WorkRemovalReview {
  const { removed } = removeWork(data, id);
  if (!removed) throw new Error('Work no longer exists.');
  return { id, fingerprint: workRemovalFingerprint(removed) };
}

export function removeReviewedWork(data: Journal, review: WorkRemovalReview) {
  const result = removeWork(data, review.id);
  if (!result.removed || workRemovalFingerprint(result.removed) !== review.fingerprint)
    throw new Error('This work or its activity changed. Review it again before deleting.');
  return { data: result.data, removed: result.removed };
}

export function restoreWork(data: Journal, removed: RemovedWork): Journal {
  const { work } = removed;
  if (
    collides(data.works, [{ row: work, index: removed.workIndex }], (row) => row.id) ||
    collides(data.editions, removed.editions, (row) => row.id) ||
    collides(data.libraryLinks, removed.libraryLinks, (row) => row.key) ||
    collides(data.readingBookmarks, removed.readingBookmarks, (row) => row.id) ||
    collides(data.listenedChapters, removed.listenedChapters, (row) => row.id) ||
    collides(data.occurrences, removed.occurrences, (row) => row.id) ||
    collides(data.edges, removed.edges, (row) => row.id)
  )
    throw new Error('Removed records conflict with current journal data.');
  const candidate: Journal = {
    ...data,
    works: reinsertRows(data.works, [{ row: work, index: removed.workIndex }]),
    occurrences: reinsertRows(data.occurrences, removed.occurrences),
    edges: reinsertRows(data.edges, removed.edges),
    ...(removed.editions.length || data.editions
      ? { editions: reinsertRows(data.editions ?? [], removed.editions) }
      : {}),
    ...(removed.libraryLinks.length || data.libraryLinks
      ? { libraryLinks: reinsertRows(data.libraryLinks ?? [], removed.libraryLinks) }
      : {}),
    ...(removed.readingBookmarks.length || data.readingBookmarks
      ? { readingBookmarks: reinsertRows(data.readingBookmarks ?? [], removed.readingBookmarks) }
      : {}),
    ...(removed.listenedChapters.length || data.listenedChapters
      ? { listenedChapters: reinsertRows(data.listenedChapters ?? [], removed.listenedChapters) }
      : {}),
  };
  if (candidate.works.length > 500) throw new Error('Journal has reached 500 works.');
  if (candidate.occurrences.length > 5000)
    throw new Error('At most 5,000 manually reported sessions.');
  if (candidate.edges.length > 2000) throw new Error('At most 2,000 relationships.');
  journal(candidate);
  return candidate;
}

export function relationshipSnapshot(row: Readonly<Edge>): Edge {
  return { id: row.id, from: row.from, to: row.to, relation: row.relation };
}

function relatedEdgesSnapshot(edges: readonly Edge[], edge: Edge): string {
  return JSON.stringify(
    edges
      .filter(({ from, to }) => from === edge.from && to === edge.to)
      .map((row) => canonicalJournalRow(row))
      .sort(),
  );
}

export function unlinkEdge(
  data: Journal,
  id: string,
  viewed?: Readonly<Edge>,
): { data: Journal; removed?: RemovedEdge } {
  const index = data.edges.findIndex((edge) => edge.id === id);
  const current = data.edges[index];
  if (viewed && (!current || canonicalJournalRow(current) !== canonicalJournalRow(viewed)))
    throw new Error('This relationship changed elsewhere. Review it before unlinking.');
  if (!current) return { data };
  const edge = relationshipSnapshot(current);
  const edges = data.edges.filter((row) => row.id !== id);
  return {
    data: { ...data, edges },
    removed: { edge, index, peers: relatedEdgesSnapshot(edges, edge) },
  };
}

export interface ReviewedEdgeRemoval {
  removal: RemovedEdge;
  endpoints: ReviewedRelationship;
}

/** Both the displayed edge and its two work identities are checked inside the write lock. */
export function unlinkReviewedRelationship(
  data: Journal,
  edge: Readonly<Edge>,
  endpoints: ReviewedRelationship,
): { data: Journal; removed?: ReviewedEdgeRemoval } {
  if (
    edge.from !== endpoints.from.id ||
    edge.to !== endpoints.to.id ||
    edge.relation !== endpoints.relation ||
    !relationshipTargetsMatch(data, endpoints)
  )
    throw new Error(
      'A work in this relationship changed. Review the current works before unlinking.',
    );
  const result = unlinkEdge(data, edge.id, edge);
  return {
    data: result.data,
    ...(result.removed ? { removed: { removal: result.removed, endpoints } } : {}),
  };
}

/** Undo must not restore an edge against works that have since changed identity. */
export function restoreReviewedRelationship(data: Journal, receipt: ReviewedEdgeRemoval): Journal {
  const { removal, endpoints } = receipt;
  if (
    removal.edge.from !== endpoints.from.id ||
    removal.edge.to !== endpoints.to.id ||
    removal.edge.relation !== endpoints.relation ||
    !relationshipTargetsMatch(data, endpoints)
  )
    throw new Error('A work in this relationship changed. Nothing was restored.');
  return restoreEdge(data, removal);
}

export function restoreEdge(data: Journal, removed: RemovedEdge): Journal {
  const edge = relationshipSnapshot(removed.edge);
  if (
    data.edges.some((row) => row.id === edge.id) ||
    relatedEdgesSnapshot(data.edges, edge) !== removed.peers
  )
    throw new Error('These relationships changed after unlinking. Nothing was restored.');
  if (
    edge.from === edge.to ||
    !RELATIONS.includes(edge.relation) ||
    !data.works.some((row) => row.id === edge.from) ||
    !data.works.some((row) => row.id === edge.to)
  )
    throw new Error('A related work was removed. Nothing was restored.');
  if (data.edges.length >= 2000) throw new Error('At most 2,000 relationships.');
  return { ...data, edges: reinsertRows(data.edges, [{ row: edge, index: removed.index }]) };
}

/** Preserve identity/category and all dependent references when correcting metadata. */

export function editWork(
  data: Journal,
  id: string,
  fields: Pick<Work, 'title' | 'creator' | 'edition' | 'note'>,
): Journal {
  const work = data.works.find((row) => row.id === id);
  if (!work) throw new Error('Work no longer exists.');
  const title = fields.title.trim();
  if (
    !title ||
    title.length > 200 ||
    fields.creator.length > 200 ||
    fields.edition.length > 200 ||
    fields.note.length > 2000
  )
    throw new Error('Invalid work details.');
  return {
    ...data,
    works: data.works.map((row) =>
      row.id === id
        ? { ...row, title, creator: fields.creator, edition: fields.edition, note: fields.note }
        : row,
    ),
  };
}

export type WorkDetails = Pick<Work, 'title' | 'creator' | 'edition' | 'note'>;
const WORK_DETAIL_KEYS = ['title', 'creator', 'edition', 'note'] as const;

export function journalWorkDetails(work: Readonly<WorkDetails>): WorkDetails {
  return { title: work.title, creator: work.creator, edition: work.edition, note: work.note };
}

export class WorkEditReviewChanged extends Error {
  constructor(
    message = 'These work details changed in another tab. Reopen the work before saving.',
  ) {
    super(message);
  }
}

/** Preserve user changes during a deliberate re-review without overwriting untouched current fields. */
export function rebaseWorkDetails(
  draft: Readonly<WorkDetails>,
  viewed: Readonly<WorkDetails>,
  current: Readonly<WorkDetails>,
): WorkDetails {
  const next = journalWorkDetails(current);
  for (const key of WORK_DETAIL_KEYS) {
    const value = key === 'title' ? draft.title.trim() : draft[key];
    if (value !== viewed[key]) next[key] = draft[key];
  }
  return next;
}

export interface WorkDetailEdit {
  previous: WorkDetails;
  written: WorkDetails;
}

export function editWorkReversible(
  data: Journal,
  id: string,
  fields: WorkDetails,
  viewed: Readonly<WorkDetails>,
): { data: Journal; edit?: WorkDetailEdit } {
  const work = data.works.find((row) => row.id === id);
  if (!work) throw new WorkEditReviewChanged('Work no longer exists.');
  const previous = journalWorkDetails(work);
  const requested = { ...fields, title: fields.title.trim() };
  const written = { ...previous };
  for (const key of WORK_DETAIL_KEYS) {
    if (requested[key] === viewed[key]) continue;
    if (previous[key] !== viewed[key] && previous[key] !== requested[key])
      throw new WorkEditReviewChanged();
    written[key] = requested[key];
  }
  if (WORK_DETAIL_KEYS.every((key) => previous[key] === written[key])) return { data };
  return { data: editWork(data, id, written), edit: { previous, written } };
}

export function undoWorkEdit(data: Journal, id: string, edit: WorkDetailEdit): Journal {
  const work = data.works.find((row) => row.id === id);
  if (!work) throw new Error('Work no longer exists.');
  const revert = journalWorkDetails(work);
  for (const key of WORK_DETAIL_KEYS) {
    if (edit.previous[key] === edit.written[key]) continue;
    if (revert[key] !== edit.written[key])
      throw new Error('These work details changed after your edit. Nothing was undone.');
    revert[key] = edit.previous[key];
  }
  return editWork(data, id, revert);
}

export function setWorkStatus(data: Journal, id: string, status: WorkStatus): Journal {
  if (!WORK_STATUSES.includes(status)) throw new Error('Invalid work status.');
  if (!data.works.some((row) => row.id === id)) throw new Error('Work no longer exists.');
  return {
    ...data,
    works: data.works.map((row) => (row.id === id ? { ...row, status } : row)),
  };
}

export interface WorkStatusEdit {
  previous: WorkStatus;
  written: WorkStatus;
}

export function setWorkStatusReversible(
  data: Journal,
  id: string,
  status: WorkStatus,
  viewed: WorkStatus,
): { data: Journal; edit?: WorkStatusEdit } {
  const work = data.works.find((row) => row.id === id);
  if (!work) throw new Error('Work no longer exists.');
  if (work.status === status) return { data };
  if (work.status !== viewed)
    throw new Error('This work status changed in another tab. Review it before changing it.');
  return {
    data: setWorkStatus(data, id, status),
    edit: { previous: work.status, written: status },
  };
}

export function undoWorkStatus(data: Journal, id: string, edit: WorkStatusEdit): Journal {
  const work = data.works.find((row) => row.id === id);
  if (!work) throw new Error('Work no longer exists.');
  if (work.status !== edit.written)
    throw new Error('This work status changed after your edit. Nothing was undone.');
  return setWorkStatus(data, id, edit.previous);
}
