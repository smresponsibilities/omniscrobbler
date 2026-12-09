import { get, update } from './storage';

export const YOUTUBE_IMPORT_KEY = 'imports:youtube';
export const MAX_YOUTUBE_BYTES = 4 * 1024 * 1024;
const MAX_ROWS = 20_000;

export interface YouTubeActivity {
  videoId: string;
  title: string;
  time: string;
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function videoId(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || raw.length > 8192) return undefined;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return undefined;
    const hosts = ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com'];
    let id: string | undefined;
    if (hosts.includes(url.hostname)) {
      if (url.pathname === '/watch' && url.searchParams.getAll('v').length === 1) {
        id = url.searchParams.get('v') ?? undefined;
      } else {
        id = /^\/(?:shorts|live)\/([\w-]{11})\/?$/.exec(url.pathname)?.[1];
      }
    } else if (url.hostname === 'youtu.be') {
      id = /^\/([\w-]{11})\/?$/.exec(url.pathname)?.[1];
    }
    return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : undefined;
  } catch {
    return undefined;
  }
}

function timestamp(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})(\.\d{1,9})?Z$/.exec(raw);
  if (!match) return undefined;
  const parsed = new Date(raw);
  if (!Number.isFinite(parsed.getTime())) return undefined;
  const canonical = parsed.toISOString();
  if (canonical.slice(0, 19) !== raw.slice(0, 19)) return undefined;
  // Retain sub-millisecond precision so separate export events do not collapse.
  const fraction = (match[3] ?? '').slice(1).padEnd(9, '0').replace(/0+$/, '');
  return fraction
    ? canonical.slice(0, 19) + '.' + fraction + 'Z'
    : canonical.slice(0, 19) + 'Z';
}

export function youtubeActivityKey(row: YouTubeActivity): string {
  return JSON.stringify([row.videoId, row.time]);
}

/** Only the watch-history JSON format. No HTML, network lookups or completion claims. */
export function parseYouTubeActivity(text: string): { rows: YouTubeActivity[]; invalid: number } {
  if (new TextEncoder().encode(text).length > MAX_YOUTUBE_BYTES) {
    throw new Error('JSON exceeds 4 MiB.');
  }
  const raw: unknown = JSON.parse(text.replace(/^\uFEFF/, ''));
  if (!Array.isArray(raw) || raw.length > MAX_ROWS) {
    throw new Error('Expected a watch-history JSON array of at most 20,000 rows.');
  }
  const rows: YouTubeActivity[] = [];
  let invalid = 0;
  for (const item of raw) {
    if (
      !record(item) ||
      (item.header !== 'YouTube' && item.header !== 'YouTube Music') ||
      (Array.isArray(item.details) && item.details.length > 0) ||
      typeof item.title !== 'string' ||
      item.title.length > 4096
    ) {
      invalid++;
      continue;
    }
    const id = videoId(item.titleUrl);
    const time = timestamp(item.time);
    const title = item.title.replace(/^Watched\s+/i, '').trim();
    if (!id || !time || !title) {
      invalid++;
      continue;
    }
    rows.push({ videoId: id, title, time });
  }
  return { rows: mergeYouTubeActivity([], rows).rows, invalid };
}

function validActivity(row: unknown): row is YouTubeActivity {
  return (
    record(row) &&
    typeof row.videoId === 'string' &&
    /^[A-Za-z0-9_-]{11}$/.test(row.videoId) &&
    typeof row.title === 'string' &&
    row.title.trim().length > 0 &&
    row.title.length <= 4096 &&
    typeof row.time === 'string' &&
    timestamp(row.time) === row.time
  );
}

export function mergeYouTubeActivity(
  existing: readonly YouTubeActivity[],
  incoming: readonly YouTubeActivity[],
): { rows: YouTubeActivity[]; added: number } {
  const map = new Map(existing.filter(validActivity).map((row) => [youtubeActivityKey(row), row]));
  const before = map.size;
  for (const row of incoming) {
    if (!validActivity(row)) throw new Error('Invalid viewing activity.');
    const key = youtubeActivityKey(row);
    if (!map.has(key)) map.set(key, row);
  }
  const timeKey = (row: YouTubeActivity) =>
    row.time.slice(0, 19) + row.time.slice(19, -1).replace(/^\./, '').padEnd(9, '0');
  const rows = [...map.values()].sort(
    (a, b) => timeKey(b).localeCompare(timeKey(a)) || a.videoId.localeCompare(b.videoId),
  );
  if (
    rows.length > MAX_ROWS ||
    new TextEncoder().encode(JSON.stringify(rows)).length > MAX_YOUTUBE_BYTES
  ) {
    throw new Error('Imported activity exceeds the local limit. No rows were changed.');
  }
  return { rows, added: map.size - before };
}

export async function listYouTubeActivity(): Promise<YouTubeActivity[]> {
  const raw = await get(YOUTUBE_IMPORT_KEY);
  return Array.isArray(raw) ? raw.filter(validActivity) : [];
}

export async function importYouTubeActivity(incoming: readonly YouTubeActivity[]): Promise<number> {
  let added = 0;
  await update(YOUTUBE_IMPORT_KEY, (raw) => {
    const result = mergeYouTubeActivity(Array.isArray(raw) ? raw : [], incoming);
    added = result.added;
    return result.rows;
  });
  return added;
}

export async function clearYouTubeActivity(): Promise<void> {
  await update(YOUTUBE_IMPORT_KEY, () => null);
}
