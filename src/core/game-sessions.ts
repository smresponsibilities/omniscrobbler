import { get, update } from './storage';
export const GAME_SESSIONS_KEY = 'imports:playnite-sessions:v1';
export const SESSION_BYTES = 2 * 1024 * 1024;
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
export interface GameSession {
  id: string;
  gameId: string;
  title: string;
  stoppedAt: number;
  seconds: number;
}
function valid(value: unknown): value is GameSession {
  if (!value || typeof value !== 'object') return false;
  const row = value as GameSession;
  return (
    typeof row.id === 'string' &&
    UUID.test(row.id) &&
    typeof row.gameId === 'string' &&
    UUID.test(row.gameId) &&
    typeof row.title === 'string' &&
    !!row.title.trim() &&
    row.title.length <= 500 &&
    Number.isSafeInteger(row.stoppedAt) &&
    row.stoppedAt > 0 &&
    row.stoppedAt <= 8640000000000 &&
    Number.isSafeInteger(row.seconds) &&
    row.seconds > 0 &&
    row.seconds <= 604800
  );
}
function clean(row: GameSession): GameSession {
  return {
    id: row.id.toLowerCase(),
    gameId: row.gameId.toLowerCase(),
    title: row.title.trim(),
    stoppedAt: row.stoppedAt,
    seconds: row.seconds,
  };
}
export function parseGameSessions(raw: string): GameSession[] {
  if (new TextEncoder().encode(raw).length > SESSION_BYTES) throw new Error('File exceeds 2 MiB.');
  const lines = raw
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .filter((line) => line.trim());
  if (lines.length > 5000) throw new Error('At most 5,000 session rows.');
  const rows: GameSession[] = [];
  for (const line of lines) {
    const value = JSON.parse(line) as
      (GameSession & { version?: unknown; source?: unknown }) | null;
    if (!value || value.version !== 1 || value.source !== 'playnite-session' || !valid(value))
      throw new Error('Invalid session row. No data changed.');
    rows.push(clean(value));
  }
  return mergeGameSessions([], rows).rows;
}
export function mergeGameSessions(existing: GameSession[], incoming: GameSession[]) {
  const map = new Map(existing.map((row) => [row.id, row]));
  const before = map.size;
  for (const row of incoming) {
    if (!valid(row)) throw new Error('Invalid game session.');
    const item = clean(row);
    const previous = map.get(item.id);
    if (previous && JSON.stringify(clean(previous)) !== JSON.stringify(item))
      throw new Error('Conflicting session ID. No rows changed.');
    map.set(item.id, item);
  }
  const rows = [...map.values()].sort(
    (a, b) => b.stoppedAt - a.stoppedAt || a.id.localeCompare(b.id),
  );
  if (rows.length > 5000 || new TextEncoder().encode(JSON.stringify(rows)).length > SESSION_BYTES)
    throw new Error('Local session storage limit reached.');
  return { rows, added: map.size - before };
}
function stored(raw: unknown): GameSession[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.length > 5000 || !raw.every(valid))
    throw new Error('Invalid stored game sessions.');
  return raw;
}
export async function loadGameSessions(): Promise<GameSession[]> {
  return stored(await get(GAME_SESSIONS_KEY));
}
export async function importGameSessions(rows: GameSession[]): Promise<number> {
  let added = 0;
  await update(GAME_SESSIONS_KEY, (raw) => {
    const result = mergeGameSessions(stored(raw), rows);
    added = result.added;
    return result.rows;
  });
  return added;
}
export async function clearGameSessions(): Promise<void> {
  await update(GAME_SESSIONS_KEY, () => null);
}
