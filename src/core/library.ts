import type { ScrobbleEvent } from '../types';
import { sourceMediaKey } from './media-identity';
import { get, update } from './storage';

export const LIBRARY_KEY = 'personal-library';
export interface PersonalEntry {
  key: string;
  title: string;
  favourite: boolean;
  rating?: number;
  note: string;
  reminder: string;
  tags?: string[];
}

export interface RemovedPersonalEntry {
  entry: PersonalEntry;
  index: number;
}

export interface PersonalEntrySaveChange {
  key: string;
  previous?: RemovedPersonalEntry;
  applied?: PersonalEntry;
}

export class StalePersonalEntryError extends Error {
  constructor() {
    super('These details changed elsewhere. Return to Library and click Refresh to review them.');
  }
}

export interface LibraryTitle {
  key: string;
  latest: ScrobbleEvent;
  completed: number;
  started: number;
}

/** Never group unrelated unresolved titles merely because their names match. */
export function libraryKey(event: ScrobbleEvent): string {
  const state = event.state;
  const ids = Object.entries(event.resolved?.ids ?? {})
    .filter(([, id]) => typeof id === 'number' || (typeof id === 'string' && id.length > 0))
    .sort(([a], [b]) => a.localeCompare(b));
  if (ids.length && event.resolved?.kind === state.kind) {
    return JSON.stringify(['provider', state.kind, ids.map(([key, id]) => [key, String(id)])]);
  }
  const source = sourceMediaKey(state);
  if (source) {
    const url = new URL(state.url);
    if (state.connectorId === 'webtoons') {
      return JSON.stringify(['webtoons', state.kind, url.searchParams.get('title_no')]);
    }
    if (state.connectorId === 'royal-road' || state.connectorId === 'ao3') {
      const work = /^\/(?:fiction|works)\/(\d+)(?:\/|$)/.exec(url.pathname)?.[1];
      if (work) return JSON.stringify([state.connectorId, state.kind, work]);
    }
    return JSON.stringify(['source', source]);
  }
  return JSON.stringify(['occurrence', event.id]);
}

export function collectLibraryTitle(titles: Map<string, LibraryTitle>, event: ScrobbleEvent): void {
  if (event.lastError === 'Cancelled by user') return;
  const key = libraryKey(event);
  const prior = titles.get(key);
  if (prior) {
    if (event.startedOnly) prior.started++;
    else prior.completed++;
    if (event.createdAt > prior.latest.createdAt) prior.latest = event;
  } else {
    titles.set(key, {
      key,
      latest: event,
      completed: event.startedOnly ? 0 : 1,
      started: event.startedOnly ? 1 : 0,
    });
  }
}

function hasControlCharacter(text: string): boolean {
  return Array.from(text).some((character) => {
    const code = character.charCodeAt(0);
    return code <= 31 || code === 127;
  });
}

/** Small, case-insensitively unique labels; old saved entries need no migration. */
export function parseLibraryTags(text: string): string[] {
  const tags = new Map<string, string>();
  for (const raw of text.split(',')) {
    const tag = raw.trim();
    if (!tag) continue;
    if (tag.length > 40 || hasControlCharacter(tag)) {
      throw new Error('Tags must contain at most 40 printable characters.');
    }
    if (!tags.has(tag.toLowerCase())) tags.set(tag.toLowerCase(), tag);
  }
  if (tags.size > 12) throw new Error('Choose at most 12 tags per title.');
  return [...tags.values()];
}

export function validatePersonalEntry(entry: PersonalEntry): boolean {
  return (
    typeof entry.key === 'string' &&
    entry.key.length > 0 &&
    entry.key.length <= 4096 &&
    typeof entry.title === 'string' &&
    entry.title.length > 0 &&
    entry.title.length <= 4096 &&
    typeof entry.favourite === 'boolean' &&
    typeof entry.note === 'string' &&
    entry.note.length <= 2000 &&
    (entry.rating === undefined ||
      (Number.isInteger(entry.rating) && entry.rating >= 1 && entry.rating <= 10)) &&
    (entry.tags === undefined ||
      (Array.isArray(entry.tags) &&
        entry.tags.length <= 12 &&
        entry.tags.every(
          (tag) =>
            typeof tag === 'string' &&
            tag.trim() === tag &&
            tag.length > 0 &&
            tag.length <= 40 &&
            !tag.includes(',') &&
            !hasControlCharacter(tag),
        ) &&
        new Set(entry.tags.map((tag) => tag.toLowerCase())).size === entry.tags.length)) &&
    typeof entry.reminder === 'string' &&
    (entry.reminder === '' ||
      (/^\d{4}-\d{2}-\d{2}$/.test(entry.reminder) &&
        Number.isFinite(Date.parse(entry.reminder)) &&
        new Date(entry.reminder).toISOString().slice(0, 10) === entry.reminder))
  );
}

export function personalEntries(raw: unknown): PersonalEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (entry): entry is PersonalEntry =>
      typeof entry === 'object' && entry !== null && validatePersonalEntry(entry),
  );
}

export async function loadPersonalEntries(): Promise<PersonalEntry[]> {
  return personalEntries(await get(LIBRARY_KEY));
}

function assertPersonalLimit(entries: PersonalEntry[]): void {
  if (
    entries.length > 1000 ||
    new TextEncoder().encode(JSON.stringify(entries)).length > 1024 * 1024
  ) {
    throw new Error('Personal library storage limit reached.');
  }
}

function hasPersonalDetails(entry: PersonalEntry): boolean {
  return Boolean(
    entry.favourite ||
    entry.rating !== undefined ||
    entry.note ||
    entry.reminder ||
    entry.tags?.length,
  );
}

function samePersonalEntry(a: PersonalEntry | undefined, b: PersonalEntry | undefined): boolean {
  if (!a || !b) return a === b;
  const aTags = a.tags ?? [];
  const bTags = b.tags ?? [];
  return (
    a.key === b.key &&
    a.title === b.title &&
    a.favourite === b.favourite &&
    a.rating === b.rating &&
    a.note === b.note &&
    a.reminder === b.reminder &&
    aTags.length === bTags.length &&
    aTags.every((tag, index) => tag === bTags[index])
  );
}

/** Copy plain fields so a later UI or storage update cannot revise a pending confirmation. */
export function personalEntrySnapshot(entry: Readonly<PersonalEntry>): PersonalEntry {
  const { key, title, favourite, rating, note, reminder, tags } = entry;
  return {
    key,
    title,
    favourite,
    note,
    reminder,
    ...(rating !== undefined && { rating }),
    ...(tags !== undefined && { tags: [...tags] }),
  };
}

export async function savePersonalEntry(entry: PersonalEntry): Promise<void> {
  if (!validatePersonalEntry(entry)) throw new Error('Invalid personal library entry.');
  await update(LIBRARY_KEY, (raw) => {
    const entries = personalEntries(raw).filter((item) => item.key !== entry.key);
    if (hasPersonalDetails(entry)) entries.push(entry);
    assertPersonalLimit(entries);
    return entries;
  });
}

export async function savePersonalEntryReversible(
  entry: PersonalEntry,
  reviewed: PersonalEntry | undefined,
): Promise<PersonalEntrySaveChange> {
  if (!validatePersonalEntry(entry)) throw new Error('Invalid personal library entry.');
  let previous: RemovedPersonalEntry | undefined;
  const applied = hasPersonalDetails(entry) ? entry : undefined;
  await update(LIBRARY_KEY, (raw) => {
    const existing = personalEntries(raw);
    const index = existing.findIndex((item) => item.key === entry.key);
    const latest = existing[index];
    if (!samePersonalEntry(latest, reviewed)) throw new StalePersonalEntryError();
    if (latest) previous = { entry: latest, index };
    const entries = existing.filter((item) => item.key !== entry.key);
    if (applied) entries.push(applied);
    assertPersonalLimit(entries);
    return entries;
  });
  return { key: entry.key, ...(previous ? { previous } : {}), ...(applied ? { applied } : {}) };
}

export async function undoPersonalEntrySave(change: PersonalEntrySaveChange): Promise<void> {
  if (!change) throw new Error('Invalid personal library change.');
  const { previous, applied } = change;
  if (
    (previous && (!validatePersonalEntry(previous.entry) || previous.entry.key !== change.key)) ||
    (applied && (!validatePersonalEntry(applied) || applied.key !== change.key))
  )
    throw new Error('Invalid personal library entry.');
  await update(LIBRARY_KEY, (raw) => {
    const entries = personalEntries(raw);
    const index = entries.findIndex((item) => item.key === change.key);
    const latest = entries[index];
    if (!latest && !previous) return raw;
    if (!samePersonalEntry(latest, applied)) throw new StalePersonalEntryError();
    if (!previous) {
      return entries.filter((item) => item.key !== change.key);
    }
    const next = entries.filter((item) => item.key !== change.key);
    next.splice(Math.min(Math.max(previous.index, 0), next.length), 0, previous.entry);
    assertPersonalLimit(next);
    return next;
  });
}

export async function removePersonalEntry(key: string): Promise<void> {
  await update(LIBRARY_KEY, (raw) => personalEntries(raw).filter((item) => item.key !== key));
}

export async function removePersonalEntryReversible(
  key: string,
  reviewed: Readonly<PersonalEntry> | undefined,
): Promise<RemovedPersonalEntry | undefined> {
  let removed: RemovedPersonalEntry | undefined;
  await update(LIBRARY_KEY, (raw) => {
    const entries = personalEntries(raw);
    const index = entries.findIndex((item) => item.key === key);
    const current = entries[index];
    if (!samePersonalEntry(current, reviewed)) throw new StalePersonalEntryError();
    if (!current) return raw;
    removed = { entry: current, index };
    return entries.filter((item) => item.key !== key);
  });
  return removed;
}

export async function restorePersonalEntry(removed: RemovedPersonalEntry): Promise<void> {
  if (!removed || !validatePersonalEntry(removed.entry))
    throw new Error('Invalid personal library entry.');
  await update(LIBRARY_KEY, (raw) => {
    const entries = personalEntries(raw);
    if (entries.some((item) => item.key === removed.entry.key))
      throw new Error('Personal library entry already exists.');
    const next = [...entries];
    next.splice(Math.min(Math.max(removed.index, 0), next.length), 0, removed.entry);
    assertPersonalLimit(next);
    return next;
  });
}

export async function clearPersonalEntries(): Promise<void> {
  await update(LIBRARY_KEY, () => null);
}

export async function clearPersonalEntriesReversible(
  reviewed: ReadonlyArray<Readonly<PersonalEntry>>,
): Promise<PersonalEntry[]> {
  const expected = new Map(reviewed.map((entry) => [entry.key, entry]));
  let cleared: PersonalEntry[] = [];
  await update(LIBRARY_KEY, (raw) => {
    const entries = personalEntries(raw);
    if (
      expected.size !== reviewed.length ||
      entries.length !== expected.size ||
      new Set(entries.map((entry) => entry.key)).size !== expected.size ||
      entries.some((entry) => !samePersonalEntry(entry, expected.get(entry.key)))
    )
      throw new StalePersonalEntryError();
    cleared = entries;
    return null;
  });
  return cleared;
}

export async function undoClearPersonalEntries(cleared: PersonalEntry[]): Promise<void> {
  if (
    !Array.isArray(cleared) ||
    cleared.some((entry) => !entry || !validatePersonalEntry(entry)) ||
    new Set(cleared.map((entry) => entry.key)).size !== cleared.length
  ) {
    throw new Error('Invalid personal library change.');
  }
  assertPersonalLimit(cleared);
  await update(LIBRARY_KEY, (raw) => {
    if (personalEntries(raw).length) throw new Error('Personal library is not empty.');
    return cleared.length ? cleared : null;
  });
}
