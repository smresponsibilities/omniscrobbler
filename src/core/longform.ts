import type { MediaState } from '../types';
import { recordPdfObservation } from './pdf-page-evidence';
import { get, set, update, withStorageLock } from './storage';
import {
  isLongformConnector,
  isLongformKind,
  longformCategory,
  type LongformCategory,
} from './custom-video';

export const LONGFORM_KEY = 'longform:v1';
export interface LongformRecord {
  id: string;
  category: LongformCategory;
  url: string;
  title: string;
  owner: string;
  updatedAt: number;
  paused: boolean;
  position: number;
  progress: number;
  duration?: number;
  intervals: Array<[number, number]>;
  dwellMs: number;
  qualified: boolean;
}

export function longformStep(
  prior: LongformRecord | undefined,
  state: MediaState,
  owner: string,
  attentionInterruptedAt?: number,
): LongformRecord | undefined {
  const category = longformCategory(state.connectorId);
  if (
    !category ||
    state.kind !== 'movie' ||
    !owner ||
    !state.rawTitle.trim() ||
    state.rawTitle.length > 500 ||
    !Number.isSafeInteger(state.capturedAt) ||
    state.capturedAt < 0 ||
    !Number.isFinite(state.progress) ||
    state.progress < 0 ||
    state.progress > 1
  )
    return prior;
  let url: URL;
  try {
    url = new URL(state.url);
  } catch {
    return prior;
  }
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname === '/' ||
    url.href.length > 2000
  )
    return prior;
  const audio = category !== 'article';
  if (!audio && (state.duration !== undefined || state.position !== undefined || state.live))
    return prior;
  if (
    audio &&
    (typeof state.duration !== 'number' ||
      !Number.isFinite(state.duration) ||
      state.duration < 30 ||
      state.duration > 86400 ||
      typeof state.position !== 'number' ||
      !Number.isFinite(state.position) ||
      state.position < 0 ||
      state.position > state.duration)
  )
    return prior;
  const position = audio ? state.position! : 0;
  const progress = audio ? position / state.duration! : state.progress;
  if (prior && state.capturedAt <= prior.updatedAt) return prior;
  const same =
    prior &&
    prior.category === category &&
    prior.url === url.href &&
    prior.title === state.rawTitle &&
    prior.duration === state.duration;
  if (!same) {
    if (state.paused) return prior;
    return {
      id: crypto.randomUUID(),
      category,
      url: url.href,
      title: state.rawTitle,
      owner,
      updatedAt: state.capturedAt,
      paused: state.paused,
      position,
      progress,
      duration: state.duration,
      intervals: [],
      dwellMs: 0,
      qualified: false,
    };
  }
  if (state.paused) {
    // A pause can end only this owner's active interval. Do not use media
    // position or document scroll reported while the owner is in the background.
    return owner !== prior.owner || prior.paused
      ? prior
      : { ...prior, updatedAt: state.capturedAt, paused: true };
  }
  const elapsed = state.capturedAt - prior.updatedAt;
  if (owner !== prior.owner && elapsed < 30000) return prior;
  const continuous =
    owner === prior.owner &&
    !prior.paused &&
    !state.paused &&
    elapsed > 0 &&
    elapsed <= 15000 &&
    (attentionInterruptedAt === undefined || attentionInterruptedAt < prior.updatedAt);
  const intervals = prior.intervals.map(([a, b]): [number, number] => [a, b]);
  if (
    audio &&
    continuous &&
    position > prior.position &&
    position - prior.position <= (elapsed / 1000) * 1.25 + 1
  )
    intervals.push([prior.position, position]);
  const merged: Array<[number, number]> = [];
  for (const interval of intervals.sort((a, b) => a[0] - b[0])) {
    const last = merged.at(-1);
    if (last && interval[0] <= last[1]) last[1] = Math.max(last[1], interval[1]);
    else merged.push(interval);
  }
  const bounded = merged.length <= 512 ? merged : prior.intervals;
  const observed = bounded.reduce((sum, [a, b]) => sum + b - a, 0);
  const dwellMs = Math.min(86400000, prior.dwellMs + (!audio && continuous ? elapsed : 0));
  return {
    ...prior,
    owner,
    updatedAt: state.capturedAt,
    paused: state.paused,
    position,
    progress,
    intervals: bounded,
    dwellMs,
    qualified:
      prior.qualified ||
      (audio
        ? observed >= state.duration! * 0.9
        : !state.paused && dwellMs >= 60000 && progress >= 0.9),
  };
}

function read(raw: unknown): LongformRecord[] {
  if (raw === undefined || raw === null) return [];
  if (
    !Array.isArray(raw) ||
    raw.length > 500 ||
    raw.some(
      (row) =>
        !row ||
        typeof row.id !== 'string' ||
        !isLongformKind(row.category) ||
        !['audio', 'podcast', 'audiobook', 'article'].includes(row.category) ||
        typeof row.title !== 'string' ||
        typeof row.url !== 'string' ||
        !Array.isArray(row.intervals) ||
        row.intervals.length > 512 ||
        !Number.isFinite(row.updatedAt),
    )
  )
    throw new Error('Invalid local long-form data.');
  return raw as LongformRecord[];
}
export async function listLongform(): Promise<LongformRecord[]> {
  return read(await get(LONGFORM_KEY));
}
export async function removeLongform(id: string): Promise<void> {
  await update(LONGFORM_KEY, (raw) => read(raw).filter((row) => row.id !== id));
}

/** Reserved transport IDs are always consumed, even when permission/evidence is absent. */
export async function routeLongform(
  state: MediaState,
  owner?: string,
  canCapture?: () => Promise<boolean>,
  attentionInterruptedAt?: number,
): Promise<boolean> {
  if (!isLongformConnector(state.connectorId)) return false;
  if (!owner || !canCapture || !(await canCapture())) return true;
  if (typeof navigator === 'undefined' || typeof navigator.locks?.request !== 'function')
    return true;
  if (state.connectorId === 'custom-pdf') {
    await recordPdfObservation(state, owner, canCapture, attentionInterruptedAt);
    return true;
  }
  await withStorageLock(LONGFORM_KEY, async () => {
    const rows = read(await get(LONGFORM_KEY));
    const prior = rows.find(
      (row) =>
        row.url === state.url &&
        row.title === state.rawTitle &&
        row.category === longformCategory(state.connectorId) &&
        row.duration === state.duration,
    );
    const next = longformStep(prior, state, owner, attentionInterruptedAt);
    if (!next || next === prior) return;
    const result = [next, ...rows.filter((row) => row.id !== prior?.id)];
    if (
      result.length > 500 ||
      new TextEncoder().encode(JSON.stringify(result)).length > 1024 * 1024
    )
      throw new Error('Long-form activity limit reached.');
    // The old grant/focus check may be stale after waiting for the writer lock.
    if (await canCapture()) await set(LONGFORM_KEY, result);
  });
  return true;
}
