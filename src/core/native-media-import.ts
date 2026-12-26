import { get, update } from './storage';

export const NATIVE_MEDIA_KEY = 'imports:native-media:v1';
export const NATIVE_MEDIA_LIMIT = 2 * 1024 * 1024;
export interface NativeObservation {
  source: 'mpris' | 'gsmtc' | 'music-applescript';
  app: string;
  title: string;
  artist: string;
  position: number;
  duration: number;
  playing: boolean;
  at: number;
}
const browserApp = /chrome|chromium|firefox|brave|edge|opera|vivaldi|browser/i;
function valid(raw: unknown): raw is NativeObservation {
  if (!raw || typeof raw !== 'object') return false;
  const row = raw as NativeObservation;
  return (
    ['mpris', 'gsmtc', 'music-applescript'].includes(row.source) &&
    (row.source !== 'music-applescript' || row.app === 'com.apple.Music') &&
    typeof row.app === 'string' &&
    !!row.app.trim() &&
    row.app.length <= 200 &&
    !browserApp.test(row.app) &&
    typeof row.title === 'string' &&
    !!row.title.trim() &&
    row.title.length <= 500 &&
    typeof row.artist === 'string' &&
    !!row.artist.trim() &&
    row.artist.length <= 500 &&
    Number.isFinite(row.duration) &&
    row.duration > 0 &&
    row.duration <= 86400 &&
    Number.isFinite(row.position) &&
    row.position >= 0 &&
    row.position <= row.duration &&
    typeof row.playing === 'boolean' &&
    Number.isSafeInteger(row.at) &&
    row.at > 0 &&
    row.at <= 8640000000000000
  );
}
function clean(row: NativeObservation): NativeObservation {
  const { source, app, title, artist, position, duration, playing, at } = row;
  return { source, app, title, artist, position, duration, playing, at };
}
export function parseNativeMedia(raw: string): NativeObservation[] {
  if (new TextEncoder().encode(raw).length > NATIVE_MEDIA_LIMIT)
    throw new Error('File exceeds 2 MiB.');
  const lines = raw
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .filter((line) => line.trim());
  if (!lines.length) throw new Error('No native observations in file.');
  if (lines.length > 5000) throw new Error('At most 5,000 native observations.');
  return mergeNativeMedia(
    [],
    lines.map((line) => {
      const row = JSON.parse(line) as { version?: unknown };
      if (row?.version !== 1 || !valid(row)) throw new Error('Invalid native observation.');
      return clean(row);
    }),
  ).rows;
}
function identity(row: NativeObservation): string {
  return JSON.stringify([row.source, row.app, row.at]);
}
export function mergeNativeMedia(existing: NativeObservation[], incoming: NativeObservation[]) {
  const map = new Map<string, NativeObservation>();
  for (const row of [...existing, ...incoming]) {
    if (!valid(row)) throw new Error('Invalid native observation.');
    const value = clean(row);
    const prior = map.get(identity(value));
    if (prior && JSON.stringify(prior) !== JSON.stringify(value))
      throw new Error('Conflicting source timestamp.');
    map.set(identity(value), value);
  }
  const rows = [...map.values()].sort((a, b) => b.at - a.at);
  if (
    rows.length > 5000 ||
    new TextEncoder().encode(JSON.stringify(rows)).length > NATIVE_MEDIA_LIMIT
  )
    throw new Error('Native observation storage limit reached.');
  return { rows, added: rows.length - existing.length };
}
function stored(raw: unknown): NativeObservation[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.length > 5000 || !raw.every(valid))
    throw new Error('Invalid stored observations.');
  return raw;
}
export class NativeMediaReviewChanged extends Error {
  constructor() {
    super('Native observations changed after review.');
  }
}

function reviewedRows(rows: readonly NativeObservation[]): string[] {
  // Compare complete allowed records, independent of sort order and key insertion order.
  return rows.map((row) => JSON.stringify(clean(row))).sort();
}

function assertReviewed(current: NativeObservation[], reviewed: string[]): void {
  if (
    current.length !== reviewed.length ||
    reviewedRows(current).some((row, i) => row !== reviewed[i])
  ) {
    throw new NativeMediaReviewChanged();
  }
}

export async function listNativeMedia() {
  return stored(await get(NATIVE_MEDIA_KEY));
}
export async function importNativeMedia(
  incoming: NativeObservation[],
  expected: readonly NativeObservation[],
) {
  let added = 0;
  const reviewed = reviewedRows(expected);
  await update(NATIVE_MEDIA_KEY, (raw) => {
    const current = stored(raw);
    assertReviewed(current, reviewed);
    const result = mergeNativeMedia(current, incoming);
    added = result.added;
    return result.added ? result.rows : (raw ?? null);
  });
  return added;
}

export async function clearNativeMedia(expected: readonly NativeObservation[]) {
  const reviewed = reviewedRows(expected);
  await update(NATIVE_MEDIA_KEY, (raw) => {
    assertReviewed(stored(raw), reviewed);
    return null;
  });
}
