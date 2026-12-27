import { browser } from 'wxt/browser';
import type { MediaState } from '../types';
import { get, set, update, withStorageLock } from './storage';
import {
  musicOrigin,
  musicSample,
  musicStep,
  type MusicSession,
  type MusicSample,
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
/** A previously reviewed occurrence must still exist unchanged before dispatch. */
export async function requireObservedListen(expected: ObservedListen): Promise<void> {
  const current = (await listObservedListens()).find((row) => row.id === expected.id);
  if (
    !current ||
    current.videoId !== expected.videoId ||
    current.title !== expected.title ||
    current.artist !== expected.artist ||
    current.listenedAt !== expected.listenedAt ||
    current.duration !== expected.duration ||
    current.observedSeconds !== expected.observedSeconds
  )
    throw new Error('Observed listen was removed or changed. Review the history again.');
}
export class ObservedMusicReviewChangedError extends Error {
  constructor() {
    super('Observed music changed. Review the latest listens before clearing.');
    this.name = 'ObservedMusicReviewChangedError';
  }
}

/** The browser prompt reviews a fixed list, not whichever records exist when the lock opens. */
export async function clearObservedListens(reviewed: readonly ObservedListen[]): Promise<void> {
  if (typeof navigator === 'undefined' || typeof navigator.locks?.request !== 'function')
    throw new Error('Cross-tab locking is unavailable. No local music was cleared.');
  const snapshot = JSON.stringify(reviewed);
  await update(MUSIC_KEY, (raw) => {
    if (!reviewed.length || JSON.stringify(read(raw).listens) !== snapshot)
      throw new ObservedMusicReviewChangedError();
    return null;
  });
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
  if (!sample) return true;
  await withStorageLock(MUSIC_KEY, async () => {
    const data = read(await get(MUSIC_KEY));
    if ((canCapture && !(await canCapture())) || (await get('settings'))?.musicCapture !== true)
      return;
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
    await set(MUSIC_KEY, result);
  });
  return true;
}

/** A fresh unique active observation, not a completed listen or remote presence claim. */
export function currentMusicSample(data: unknown, now = Date.now()): MusicSample | undefined {
  const sessions = Object.values(read(data).sessions);
  const candidates = sessions
    .map((session) => session.last)
    .filter(
      (sample) =>
        sample &&
        sample.paused === false &&
        Number.isSafeInteger(sample.at) &&
        sample.at <= now &&
        now - sample.at <= 15000 &&
        Number.isFinite(sample.duration) &&
        sample.duration > 30 &&
        sample.duration <= 86400 &&
        Number.isFinite(sample.position) &&
        sample.position >= 0 &&
        sample.position <= sample.duration &&
        typeof sample.title === 'string' &&
        !!sample.title.trim() &&
        sample.title.length <= 500 &&
        typeof sample.artist === 'string' &&
        !!sample.artist.trim() &&
        sample.artist.length <= 500 &&
        /^[A-Za-z0-9_-]{11}$/.test(sample.videoId),
    );
  return candidates.length === 1 ? candidates[0] : undefined;
}
export async function currentMusic(): Promise<MusicSample | undefined> {
  if (
    (await get('settings'))?.musicCapture !== true ||
    !(await browser.permissions.contains({ origins: ['https://music.youtube.com/*'] }))
  )
    return undefined;
  return currentMusicSample(await get(MUSIC_KEY));
}
