import type { MediaKind, ScrobbleEvent } from '../types';
import { observedEpisode, observedSeason } from './episode-evidence';

export const MANUAL_HISTORY_CONNECTOR = 'manual-history';
const ID_PREFIX = `${MANUAL_HISTORY_CONNECTOR}-`;
const ID = /^manual-history-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const KINDS: readonly MediaKind[] = ['movie', 'show', 'anime', 'manga', 'novel'];

export interface ManualHistoryDraft {
  title: string;
  kind: MediaKind;
  date: string;
  season?: string | number;
  episode?: string | number;
  chapter?: string | number;
}

export function newManualHistoryId(): string {
  return ID_PREFIX + crypto.randomUUID();
}

export function isManualHistoryId(id: unknown): boolean {
  return typeof id === 'string' && id.startsWith(ID_PREFIX);
}

/** Both identifiers are reserved. A stripped or damaged discriminator cannot enable delivery. */
export function isManualHistoryRecord(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const row = value as Partial<ScrobbleEvent>;
  return isManualHistoryId(row.id) || row.state?.connectorId === MANUAL_HISTORY_CONNECTOR;
}

/** Valid recorded civil day; independent from the browser's current timezone. */
export function manualHistoryDay(row: ScrobbleEvent): string | undefined {
  return isManualHistoryId(row.id) &&
    Number.isSafeInteger(row.createdAt) &&
    row.createdAt >= 0 &&
    calendarParts(row.manualDate)
    ? row.manualDate
    : undefined;
}

export function localCompletionDay(value = new Date()): string {
  return [
    String(value.getFullYear()).padStart(4, '0'),
    String(value.getMonth() + 1).padStart(2, '0'),
    String(value.getDate()).padStart(2, '0'),
  ].join('-');
}

function calendarParts(date: unknown): [number, number, number] | undefined {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return undefined;
  const [y, month, d] = date.split('-').map(Number) as [number, number, number];
  const m = month - 1;
  const utc = new Date(Date.UTC(y, m, d));
  if (y < 1970 || utc.getUTCFullYear() !== y || utc.getUTCMonth() !== m || utc.getUTCDate() !== d)
    return undefined;
  return [y, m, d];
}

export function manualHistoryInput(draft: ManualHistoryDraft) {
  const title = typeof draft.title === 'string' ? draft.title.trim() : '';
  if (
    !title ||
    title.length > 500 ||
    [...title].some((c) => {
      const n = c.charCodeAt(0);
      return n < 32 || n === 127;
    })
  )
    throw new Error('Enter a title of 1–500 characters on one line.');
  if (!KINDS.includes(draft.kind)) throw new Error('Choose a media type.');
  if (!calendarParts(draft.date)) throw new Error('Enter a valid completion date (1970 or later).');
  const has = (value: unknown) => value !== undefined && value !== '';
  const videoSeries = draft.kind === 'show' || draft.kind === 'anime';
  const reading = draft.kind === 'manga' || draft.kind === 'novel';
  const season = videoSeries ? observedSeason(draft.season) : undefined;
  const episode = videoSeries ? observedEpisode(draft.episode) : undefined;
  const chapter = reading ? observedEpisode(draft.chapter) : undefined;
  if (videoSeries && has(draft.season) && season === undefined)
    throw new Error('Season must be a whole number from 0 to 100,000.');
  if (
    (videoSeries && has(draft.episode) && episode === undefined) ||
    (reading && has(draft.chapter) && chapter === undefined)
  )
    throw new Error(
      'Episode or chapter must be between 0 and 100,000, with at most three decimal places.',
    );
  return { title, kind: draft.kind, date: draft.date, season, episode, chapter };
}

export function manualHistoryTime(day: string, now: number): number {
  const parts = calendarParts(day);
  const current = new Date(now);
  if (!parts || day > localCompletionDay(current))
    throw new Error('Completion date cannot be in the future.');
  if (day === localCompletionDay(current)) return now;
  const localNoon = new Date(...parts, 12);
  if (localCompletionDay(localNoon) !== day)
    throw new Error('That calendar date does not exist in this time zone.');
  return Math.max(0, localNoon.getTime());
}

export function buildManualHistoryRecord(
  id: string,
  draft: ReturnType<typeof manualHistoryInput>,
  time: number,
  corrected = false,
): ScrobbleEvent {
  if (!ID.test(id) || !Number.isSafeInteger(time) || time < 0 || time > 8_640_000_000_000_000)
    throw new Error('Invalid manual History identity.');
  return {
    id,
    createdAt: time,
    manualDate: draft.date,
    state: {
      connectorId: MANUAL_HISTORY_CONNECTOR,
      kind: draft.kind,
      url: '',
      rawTitle: draft.title,
      progress: 1,
      paused: false,
      capturedAt: time,
      ...(draft.season === undefined ? {} : { season: draft.season }),
      ...(draft.episode === undefined ? {} : { episode: draft.episode }),
      ...(draft.chapter === undefined ? {} : { chapter: draft.chapter }),
    },
    status: 'pending',
    attempts: 0,
    delivered: {},
    resolutionPending: false,
    ...(corrected ? { corrected: true } : {}),
  };
}

/** Keep only the explicitly typed fields. Imports cannot add URL, provider or queue data. */
export function portableManualHistoryRecord(value: unknown): ScrobbleEvent | undefined {
  if (!isManualHistoryRecord(value)) return undefined;
  const row = value as ScrobbleEvent;
  try {
    const input = manualHistoryInput({
      title: row.state.rawTitle,
      kind: row.state.kind,
      date: row.manualDate ?? '',
      season: row.state.season,
      episode: row.state.episode,
      chapter: row.state.chapter,
    });
    return buildManualHistoryRecord(row.id, input, row.createdAt, row.corrected === true);
  } catch {
    return undefined;
  }
}

export function manualHistoryBasis(row: ScrobbleEvent): string {
  return JSON.stringify([
    row.id,
    row.createdAt,
    row.manualDate,
    row.state.rawTitle,
    row.state.kind,
    row.state.season,
    row.state.episode,
    row.state.chapter,
  ]);
}
