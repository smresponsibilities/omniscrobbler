import { get, update } from './storage';

export const PLAYNITE_KEY = 'imports:playnite:v1';
export const PLAYNITE_MAX_BYTES = 2 * 1024 * 1024;
const MAX_GAMES = 5000;
export interface ImportedGame {
  id: string;
  title: string;
  seconds: number;
}
function validGame(value: unknown): value is ImportedGame {
  if (!value || typeof value !== 'object') return false;
  const row = value as ImportedGame;
  return (
    typeof row.id === 'string' &&
    /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(row.id) &&
    typeof row.title === 'string' &&
    !!row.title.trim() &&
    row.title.length <= 500 &&
    Number.isSafeInteger(row.seconds) &&
    row.seconds >= 0
  );
}
export function parsePlaynite(raw: string): { rows: ImportedGame[]; skipped: number } {
  if (new TextEncoder().encode(raw).length > PLAYNITE_MAX_BYTES)
    throw new Error('File exceeds 2 MiB.');
  const value = JSON.parse(raw.replace(/^\uFEFF/, '')) as {
    version?: unknown;
    source?: unknown;
    games?: unknown;
  };
  if (
    !value ||
    value.version !== 1 ||
    value.source !== 'playnite' ||
    !Array.isArray(value.games) ||
    value.games.length > MAX_GAMES
  )
    throw new Error('Expected OmniScrobbler Playnite snapshot v1.');
  const rows: ImportedGame[] = [];
  let skipped = 0;
  for (const item of value.games) {
    if (!validGame(item)) {
      skipped++;
      continue;
    }
    rows.push({ id: item.id.toLowerCase(), title: item.title.trim(), seconds: item.seconds });
  }
  if (new Set(rows.map((row) => row.id)).size !== rows.length)
    throw new Error('Duplicate game IDs; export a fresh snapshot.');
  return { rows, skipped };
}
function stored(raw: unknown): ImportedGame[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.length > MAX_GAMES || !raw.every(validGame))
    throw new Error('Invalid stored game snapshot.');
  return raw;
}
/** Snapshots are cumulative counters, not individual sessions. Never add playtime totals. */
export function compareGames(existing: ImportedGame[], incoming: ImportedGame[]) {
  const map = new Map(existing.map((row) => [row.id, row]));
  let added = 0,
    changed = 0,
    decreased = 0;
  for (const row of incoming) {
    const old = map.get(row.id);
    if (!old) added++;
    else if (old.seconds !== row.seconds || old.title !== row.title) {
      changed++;
      if (row.seconds < old.seconds) decreased++;
    }
  }
  return {
    added,
    changed,
    decreased,
    removed: existing.filter((row) => !incoming.some((item) => item.id === row.id)).length,
  };
}
export async function loadGames(): Promise<ImportedGame[]> {
  return stored(await get(PLAYNITE_KEY));
}
export async function replaceGames(rows: ImportedGame[]): Promise<void> {
  if (
    !rows.every(validGame) ||
    rows.length > MAX_GAMES ||
    new Set(rows.map((row) => row.id)).size !== rows.length
  )
    throw new Error('Invalid snapshot.');
  const safe = rows.map(({ id, title, seconds }) => ({ id, title, seconds }));
  if (new TextEncoder().encode(JSON.stringify(safe)).length > PLAYNITE_MAX_BYTES)
    throw new Error('Local snapshot limit reached.');
  await update(PLAYNITE_KEY, () => safe);
}
export async function clearGames(): Promise<void> {
  await update(PLAYNITE_KEY, () => null);
}
