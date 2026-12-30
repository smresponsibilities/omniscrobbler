import type { ObservedListen } from './music-observation';

// Maloja 3.2.12 consumes the maloja_export[_0-9]*.json filename and
// reads track title/artists/length, visit time, and observed duration.
const MAX_ROWS = 5_000;
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_TIME_MS = 253402300799999; // end of UTC 9999; filenames remain numeric
const INVALID = 'Observed music contains a value that cannot be exported to Maloja.';

function readableText(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 500 || value.includes('\0'))
    throw new Error(INVALID);
  return value;
}

function seconds(milliseconds: number): number {
  if (!Number.isSafeInteger(milliseconds) || milliseconds < 0 || milliseconds > MAX_TIME_MS)
    throw new Error(INVALID);
  return Math.floor(milliseconds / 1000);
}

/** A local file only. Never includes IDs, URLs, provider accounts or any API operation. */
export function malojaMusicFile(listens: readonly ObservedListen[], now = Date.now()) {
  if (!Array.isArray(listens) || listens.length === 0 || listens.length > MAX_ROWS)
    throw new Error('No eligible number of observed listens to export.');
  const export_time = seconds(now);
  const scrobbles = listens.map((row) => {
    if (
      !row ||
      !Number.isFinite(row.duration) ||
      row.duration <= 30 ||
      row.duration > 86400 ||
      !Number.isFinite(row.observedSeconds) ||
      row.observedSeconds < Math.min(row.duration / 2, 240) ||
      row.observedSeconds > row.duration
    )
      throw new Error(INVALID);
    return {
      time: seconds(row.listenedAt),
      duration: Math.floor(row.observedSeconds),
      track: {
        title: readableText(row.title),
        artists: [readableText(row.artist)],
        length: Math.floor(row.duration),
      },
    };
  });
  const content = JSON.stringify({ maloja: { export_time }, scrobbles }, null, 2) + '\n';
  if (new TextEncoder().encode(content).length > MAX_BYTES)
    throw new Error('The Maloja export is too large. No file was created.');
  const stamp = new Date(now)
    .toISOString()
    .slice(0, -1)
    .replace(/[-T:.]/g, '_');
  return { filename: 'maloja_export_' + stamp + '.json', content };
}
