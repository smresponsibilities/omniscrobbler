import { csvRows } from './netflix-import';
import { get, update } from './storage';

export const PRIME_VIDEO_IMPORT_KEY = 'imports:prime-video';
export const MAX_PRIME_VIDEO_BYTES = 4 * 1024 * 1024;
const MAX_ROWS = 5000;

export interface PrimeViewingActivity {
  time: string;
  type: 'movie' | 'series';
  title: string;
  episodeTitle?: string;
  titleId?: string;
  episodeId?: string;
  ordinal: number;
}

const columns = [
  'date watched',
  'type',
  'title',
  'episode title',
  'global title identifier',
  'episode global title identifier',
  'path',
  'episode path',
  'image url',
];

function primeTime(raw: string): string | undefined {
  const value = raw.trim();
  if (/^\d{1,13}$/.test(value)) {
    const ms = Number(value);
    if (!Number.isSafeInteger(ms)) return undefined;
    const date = new Date(ms);
    if (!Number.isFinite(date.getTime())) return undefined;
    const year = date.getUTCFullYear();
    return year >= 1990 && year <= 2100 ? date.toISOString() : undefined;
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?Z?$/.exec(
    value,
  );
  if (!match) return undefined;
  const canonical = `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6]}.${(match[7] ?? '').padEnd(3, '0')}Z`;
  const date = new Date(canonical);
  if (!Number.isFinite(date.getTime()) || date.toISOString() !== canonical) return undefined;
  const year = date.getUTCFullYear();
  return year >= 1990 && year <= 2100 ? canonical : undefined;
}

export function primeVideoActivityKey(row: PrimeViewingActivity): string {
  return JSON.stringify([
    row.time,
    row.type,
    row.title,
    row.episodeTitle ?? '',
    row.titleId ?? '',
    row.episodeId ?? '',
    row.ordinal,
  ]);
}

function validActivity(row: unknown): row is PrimeViewingActivity {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return false;
  const value = row as PrimeViewingActivity;
  const optional = (field: unknown, maxLength: number) =>
    field === undefined ||
    (typeof field === 'string' && field.trim().length > 0 && field.length <= maxLength);
  return (
    (value.type === 'movie' || value.type === 'series') &&
    typeof value.title === 'string' &&
    value.title.trim().length > 0 &&
    value.title.length <= 4096 &&
    typeof value.time === 'string' &&
    primeTime(value.time) === value.time &&
    optional(value.episodeTitle, 4096) &&
    optional(value.titleId, 500) &&
    optional(value.episodeId, 500) &&
    Number.isSafeInteger(value.ordinal) &&
    value.ordinal >= 1 &&
    value.ordinal <= MAX_ROWS
  );
}

export function parsePrimeVideoActivity(text: string): {
  rows: PrimeViewingActivity[];
  invalid: number;
} {
  const [header, ...body] = csvRows(
    text,
    9,
    'Expected 9 Prime Video watch-history columns.',
    MAX_PRIME_VIDEO_BYTES,
  );
  if (
    header?.length !== columns.length ||
    header.some((cell, index) => cell.trim().toLowerCase() !== columns[index])
  ) {
    throw new Error('Expected Prime Video watch-history CSV with the nine documented columns.');
  }
  const rows: PrimeViewingActivity[] = [];
  const counts = new Map<string, number>();
  let invalid = 0;
  for (const row of body) {
    const time = primeTime(row[0] ?? '');
    const typeValue = row[1]?.trim().toLowerCase();
    const type: 'movie' | 'series' | undefined =
      typeValue === 'movie' ? 'movie' : typeValue === 'series' ? 'series' : undefined;
    const title = row[2]?.trim();
    const episodeTitle = row[3]?.trim() || undefined;
    const titleId = row[4]?.trim() || undefined;
    const episodeId = row[5]?.trim() || undefined;
    if (
      row.length !== 9 ||
      !time ||
      !type ||
      !title ||
      title.length > 4096 ||
      (episodeTitle !== undefined && episodeTitle.length > 4096) ||
      (titleId !== undefined && titleId.length > 500) ||
      (episodeId !== undefined && episodeId.length > 500)
    ) {
      invalid++;
      continue;
    }
    const base: Omit<PrimeViewingActivity, 'ordinal'> = {
      time,
      type,
      title,
      ...(episodeTitle !== undefined ? { episodeTitle } : {}),
      ...(titleId !== undefined ? { titleId } : {}),
      ...(episodeId !== undefined ? { episodeId } : {}),
    };
    const baseKey = JSON.stringify([
      base.time,
      base.type,
      base.title,
      base.episodeTitle ?? '',
      base.titleId ?? '',
      base.episodeId ?? '',
    ]);
    const ordinal = (counts.get(baseKey) ?? 0) + 1;
    counts.set(baseKey, ordinal);
    rows.push({ ...base, ordinal });
  }
  return { rows: mergePrimeVideoActivity([], rows).rows, invalid };
}

export function mergePrimeVideoActivity(
  existing: readonly PrimeViewingActivity[],
  incoming: readonly PrimeViewingActivity[],
): { rows: PrimeViewingActivity[]; added: number } {
  const map = new Map(
    existing.filter(validActivity).map((row) => [primeVideoActivityKey(row), row]),
  );
  const before = map.size;
  for (const row of incoming) {
    if (!validActivity(row)) throw new Error('Invalid Prime Video activity.');
    const key = primeVideoActivityKey(row);
    if (!map.has(key)) map.set(key, row);
  }
  const rows = [...map.values()].sort(
    (a, b) =>
      b.time.localeCompare(a.time) || a.title.localeCompare(b.title) || a.ordinal - b.ordinal,
  );
  if (
    rows.length > MAX_ROWS ||
    new TextEncoder().encode(JSON.stringify(rows)).length > MAX_PRIME_VIDEO_BYTES
  ) {
    throw new Error('Imported Prime Video activity exceeds the local limit. No rows were changed.');
  }
  return { rows, added: map.size - before };
}

export async function listPrimeVideoActivity(): Promise<PrimeViewingActivity[]> {
  const raw = await get(PRIME_VIDEO_IMPORT_KEY);
  return Array.isArray(raw) ? raw.filter(validActivity) : [];
}

export async function importPrimeVideoActivity(
  incoming: readonly PrimeViewingActivity[],
): Promise<number> {
  let added = 0;
  await update(PRIME_VIDEO_IMPORT_KEY, (raw) => {
    const result = mergePrimeVideoActivity(
      Array.isArray(raw) ? (raw as PrimeViewingActivity[]) : [],
      incoming,
    );
    added = result.added;
    return result.rows;
  });
  return added;
}

export async function clearPrimeVideoActivity(): Promise<void> {
  await update(PRIME_VIDEO_IMPORT_KEY, () => null);
}
