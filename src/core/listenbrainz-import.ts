import { get, update } from './storage';

export const LISTENBRAINZ_KEY = 'imports:listenbrainz:v1';
export const MAX_LISTEN_BYTES = 4 * 1024 * 1024;
const MAX_ROWS = 20000;

export interface ImportedListen {
  listenedAt: number;
  artist: string;
  track: string;
  release: string;
  recordingMsid?: string;
}

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function text(value: unknown, optional = false): string | undefined {
  if (value === undefined && optional) return '';
  return typeof value === 'string' && value.length <= 1000 && (optional || value.trim())
    ? value.trim()
    : undefined;
}

function stamp(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value > 0 &&
    value <= 8_640_000_000_000
  );
}

function validMsid(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
}

export function listenKey(row: ImportedListen): string {
  return JSON.stringify([
    row.listenedAt,
    row.recordingMsid ?? '',
    row.artist,
    row.track,
    row.release,
  ]);
}

function parseRow(value: unknown): ImportedListen | undefined {
  if (
    !object(value) ||
    !stamp(value.listened_at) ||
    value.playing_now === true ||
    !object(value.track_metadata)
  )
    return undefined;
  const artist = text(value.track_metadata.artist_name);
  const track = text(value.track_metadata.track_name);
  const release = text(value.track_metadata.release_name, true);
  if (!artist || !track || release === undefined) return undefined;
  return {
    listenedAt: value.listened_at,
    artist,
    track,
    release,
    ...(validMsid(value.recording_msid)
      ? { recordingMsid: value.recording_msid.toLowerCase() }
      : {}),
  };
}

/** Official archive monthly JSONL. Ignore usernames, source URLs, additional info and other metadata. */
export function parseListenbrainz(raw: string): {
  rows: ImportedListen[];
  skipped: number;
  duplicates: number;
} {
  if (new TextEncoder().encode(raw).length > MAX_LISTEN_BYTES)
    throw new Error('File exceeds 4 MiB.');
  const lines = raw
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .filter((line) => line.trim());
  if (lines.length > MAX_ROWS) throw new Error('Import at most 20,000 listens per file.');
  const map = new Map<string, ImportedListen>();
  let skipped = 0;
  let duplicates = 0;
  for (const line of lines) {
    try {
      const row = parseRow(JSON.parse(line));
      if (!row) {
        skipped++;
        continue;
      }
      const key = listenKey(row);
      if (map.has(key)) duplicates++;
      else map.set(key, row);
    } catch {
      skipped++;
    }
  }
  return { rows: [...map.values()], skipped, duplicates };
}

function isListen(value: unknown): value is ImportedListen {
  return (
    object(value) &&
    stamp(value.listenedAt) &&
    typeof value.artist === 'string' &&
    !!text(value.artist) &&
    typeof value.track === 'string' &&
    !!text(value.track) &&
    typeof value.release === 'string' &&
    text(value.release, true) !== undefined &&
    (value.recordingMsid === undefined || validMsid(value.recordingMsid))
  );
}

function stored(raw: unknown): ImportedListen[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.length > MAX_ROWS || !raw.every(isListen))
    throw new Error('Invalid stored listening history. Preserve the original.');
  return raw;
}

export function mergeListens(
  existing: ImportedListen[],
  incoming: ImportedListen[],
): { rows: ImportedListen[]; added: number } {
  const map = new Map(existing.map((row) => [listenKey(row), row]));
  const before = map.size;
  for (const row of incoming) {
    if (!isListen(row)) throw new Error('Invalid listen.');
    const safe: ImportedListen = {
      listenedAt: row.listenedAt,
      artist: row.artist,
      track: row.track,
      release: row.release,
      ...(row.recordingMsid ? { recordingMsid: row.recordingMsid } : {}),
    };
    const key = listenKey(safe);
    if (!map.has(key)) map.set(key, safe);
  }
  const rows = [...map.values()].sort(
    (a, b) => b.listenedAt - a.listenedAt || listenKey(a).localeCompare(listenKey(b)),
  );
  if (
    rows.length > MAX_ROWS ||
    new TextEncoder().encode(JSON.stringify(rows)).length > MAX_LISTEN_BYTES
  )
    throw new Error('Local music import limit reached. No rows changed.');
  return { rows, added: map.size - before };
}

export async function readListens(): Promise<ImportedListen[]> {
  return stored(await get(LISTENBRAINZ_KEY));
}
export async function importListens(rows: ImportedListen[]): Promise<number> {
  let added = 0;
  await update(LISTENBRAINZ_KEY, (raw) => {
    const result = mergeListens(stored(raw), rows);
    added = result.added;
    return result.rows;
  });
  return added;
}
export async function clearListens(): Promise<void> {
  await update(LISTENBRAINZ_KEY, () => null);
}
