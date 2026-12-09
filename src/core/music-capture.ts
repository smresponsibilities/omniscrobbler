import type { MediaState } from '../types';
import { get, update } from './storage';
import {
  musicOrigin,
  musicSample,
  musicStep,
  type MusicSession,
  type ObservedListen,
} from './music-observation';

export const MUSIC_KEY = 'music-capture:v1';
interface MusicData {
  version: 1;
  sessions: Record<string, MusicSession>;
  listens: ObservedListen[];
}
function read(raw: unknown): MusicData {
  if (raw === undefined || raw === null) return { version: 1, sessions: {}, listens: [] };
  const value = raw as MusicData;
  if (value.version !== 1 || !value.sessions || !Array.isArray(value.listens))
    throw new Error('Unsupported local music data.');
  return value;
}
export async function listObservedListens(): Promise<ObservedListen[]> {
  return read(await get(MUSIC_KEY)).listens;
}
export async function clearObservedListens(): Promise<void> {
  await update(MUSIC_KEY, () => null);
}

/** Always consume this exact music origin instead of falling back to ordinary video delivery. */
export async function routeMusic(
  state: MediaState,
  occurrence: string | undefined,
  canCapture?: () => Promise<boolean>,
): Promise<boolean> {
  if (!musicOrigin(state.url)) return false;
  if (
    (await get('settings'))?.musicCapture !== true ||
    !occurrence ||
    !/^[a-zA-Z0-9_-]{1,128}$/.test(occurrence)
  )
    return true;
  const sample = musicSample(state);
  if (
    !sample ||
    (canCapture && !(await canCapture())) ||
    (await get('settings'))?.musicCapture !== true
  )
    return true;
  await update(MUSIC_KEY, (raw) => {
    const data = read(raw);
    const prior = Object.hasOwn(data.sessions, occurrence) ? data.sessions[occurrence] : undefined;
    const next = musicStep(prior, sample, occurrence);
    const sessions = Object.fromEntries(
      Object.entries(data.sessions).filter(
        ([id, session]) => id === occurrence || sample.at - session.last.at <= 24 * 60 * 60 * 1000,
      ),
    );
    if (!prior && Object.keys(sessions).length >= 100)
      throw new Error('Local music session limit reached.');
    sessions[occurrence] = next.session;
    const listens =
      next.listen && !data.listens.some((row) => row.id === occurrence)
        ? [next.listen, ...data.listens]
        : data.listens;
    const result: MusicData = { version: 1, sessions, listens };
    if (
      listens.length > 5000 ||
      new TextEncoder().encode(JSON.stringify(result)).length > 2 * 1024 * 1024
    )
      throw new Error('Local music storage limit reached. Export or clear existing records.');
    return result;
  });
  return true;
}
