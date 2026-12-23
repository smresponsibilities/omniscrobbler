import { get, update } from './storage';

export const IMPORT_SOURCES = [
  { key: 'imports:netflix', label: 'Netflix viewing activity', field: 'date' },
  { key: 'imports:youtube', label: 'YouTube viewing activity', field: 'time' },
  { key: 'imports:prime-video', label: 'Prime Video viewing activity', field: 'time' },
  { key: 'imports:listenbrainz:v1', label: 'ListenBrainz imported listens', field: 'listenedAt' },
  { key: 'imports:playnite-sessions:v1', label: 'Playnite imported sessions', field: 'stoppedAt' },
] as const;

export type ImportSource = (typeof IMPORT_SOURCES)[number]['key'];

function source(key: ImportSource) {
  const item = IMPORT_SOURCES.find((entry) => entry.key === key);
  if (!item) throw new Error('Unsupported import source.');
  return item;
}

function rows(raw: unknown): unknown[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.length > 20000) throw new Error('Invalid import storage.');
  return raw;
}

function dateValue(value: unknown, field: string): number | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const date = (value as Record<string, unknown>)[field];
  if (field === 'date' || field === 'time') {
    if (typeof date !== 'string') return undefined;
    if (
      field === 'date'
        ? !/^\d{4}-\d{2}-\d{2}$/.test(date)
        : !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z$/.test(date)
    )
      return undefined;
    const ms = Date.parse(date);
    if (!Number.isFinite(ms)) return undefined;
    if (
      new Date(ms).toISOString().slice(0, field === 'date' ? 10 : 19) !==
      date.slice(0, field === 'date' ? 10 : 19)
    )
      return undefined;
    return ms;
  }
  return typeof date === 'number' &&
    Number.isSafeInteger(date) &&
    date > 0 &&
    date <= 8_640_000_000_000
    ? date * 1000
    : undefined;
}

export function cutoffDay(day: string): number {
  const ms = dateValue({ date: day }, 'date');
  if (ms === undefined) throw new Error('Choose a valid UTC cutoff date.');
  return ms;
}

export function planRetention(key: ImportSource, raw: unknown, day: string) {
  const field = source(key).field;
  const cutoff = cutoffDay(day);
  const input = rows(raw);
  let unknownDates = 0;
  const kept = input.filter((row) => {
    const date = dateValue(row, field);
    if (date === undefined) {
      unknownDates++;
      return true;
    }
    return date >= cutoff;
  });
  return { kept, removed: input.length - kept.length, unknownDates };
}

export interface RetentionPreview {
  key: ImportSource;
  day: string;
  snapshot: string;
  removed: number;
  unknownDates: number;
}

export async function previewRetention(key: ImportSource, day: string): Promise<RetentionPreview> {
  source(key);
  const raw = rows(await get(key));
  const { removed, unknownDates } = planRetention(key, raw, day);
  return { key, day, snapshot: JSON.stringify(raw), removed, unknownDates };
}

/** Explicit, single-store commit. A stale preview cannot delete newly imported data. */
export async function commitRetention(preview: RetentionPreview): Promise<number> {
  source(preview.key);
  if (typeof navigator === 'undefined' || typeof navigator.locks?.request !== 'function')
    throw new Error('Cross-context storage locking unavailable. No rows changed.');
  let removed = 0;
  await update(preview.key, (raw) => {
    const input = rows(raw);
    if (JSON.stringify(input) !== preview.snapshot)
      throw new Error('Imported data changed. Review a new preview.');
    const plan = planRetention(preview.key, input, preview.day);
    if (plan.removed !== preview.removed || plan.unknownDates !== preview.unknownDates)
      throw new Error('Preview changed. Review again.');
    removed = plan.removed;
    return removed ? plan.kept : (raw ?? null);
  });
  return removed;
}

export async function importUsage() {
  return Promise.all(
    IMPORT_SOURCES.map(async (item) => {
      try {
        const raw = rows(await get(item.key));
        return {
          ...item,
          count: raw.length,
          bytes: raw.length ? new TextEncoder().encode(JSON.stringify(raw)).length : 0,
          error: false,
        };
      } catch {
        return { ...item, count: 0, bytes: 0, error: true };
      }
    }),
  );
}
