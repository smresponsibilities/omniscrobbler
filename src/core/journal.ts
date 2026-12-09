import { get, update } from './storage';

export const JOURNAL_KEY = 'journal:v1';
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
export type WorkStatus = 'planned' | 'active' | 'finished';

export interface Work {
  id: string;
  title: string;
  category: Category;
  creator: string;
  edition: string;
  status: WorkStatus;
  note: string;
}
export interface ManualOccurrence {
  id: string;
  workId: string;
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
export interface Journal {
  version: 1;
  works: Work[];
  occurrences: ManualOccurrence[];
  edges: Edge[];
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
    !['planned', 'active', 'finished'].includes(fields.status)
  )
    throw new Error('Invalid work details.');
  return { ...data, works: [...data.works, { ...fields, title, id: crypto.randomUUID() }] };
}

export function addOccurrence(
  data: Journal,
  input: Omit<ManualOccurrence, 'id' | 'provenance'>,
): Journal {
  const date = new Date(input.date + 'T00:00:00Z');
  if (
    !data.works.some((work) => work.id === input.workId) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(input.date) ||
    !Number.isFinite(date.getTime()) ||
    date.toISOString().slice(0, 10) !== input.date ||
    !Number.isInteger(input.minutes) ||
    input.minutes < 0 ||
    input.minutes > 1440 ||
    typeof input.completed !== 'boolean'
  )
    throw new Error('Invalid session.');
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

export function deleteWork(data: Journal, id: string): Journal {
  return {
    ...data,
    works: data.works.filter((work) => work.id !== id),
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
    ...(includeActivity ? { occurrences: data.occurrences } : {}),
  };
}

export function journalJsonl(data: Journal, includeActivity = false, includeNotes = false): string {
  const exported = journalExport(data, includeActivity, includeNotes);
  return (
    [
      JSON.stringify({ type: 'manifest', version: 1, provenance: exported.provenance }),
      ...exported.works.map((work) => JSON.stringify({ type: 'work', ...work })),
      ...exported.edges.map((edge) => JSON.stringify({ type: 'relationship', ...edge })),
      ...(exported.occurrences ?? []).map((row) => JSON.stringify({ type: 'occurrence', ...row })),
    ].join('\n') + '\n'
  );
}

export async function readJournal(): Promise<Journal> {
  return journal(await get(JOURNAL_KEY));
}
export async function changeJournal(edit: (data: Journal) => Journal): Promise<void> {
  await update(JOURNAL_KEY, (raw) => {
    const next = edit(journal(raw));
    if (new TextEncoder().encode(JSON.stringify(next)).length > 1024 * 1024)
      throw new Error('Journal storage limit reached; export and delete old records.');
    return next;
  });
}
