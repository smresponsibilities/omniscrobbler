import type { MediaKind, ScrobbleEvent } from '../types';
import { get, set, withStorageLock } from './storage';
import { safeResumeUrl } from './work-resume';

export const ALTERNATE_RESUME_KEY = 'work-resume:alternates:v1';
export const ALTERNATE_UNITS = ['none', 'seconds'] as const;
export type AlternateUnit = (typeof ALTERNATE_UNITS)[number];

export interface AlternateResumeMap {
  id: string;
  workId: string;
  kind: MediaKind;
  label: string;
  url: string;
  /** `seconds` is an explicit user assertion that the event position maps to this source. */
  unit: AlternateUnit;
  updatedAt: number;
}

const KINDS: readonly MediaKind[] = ['movie', 'show', 'anime', 'manga', 'novel'];
const MAX_MAPS = 200;

function baseEvent(url: string, kind: MediaKind): ScrobbleEvent {
  return {
    id: 'alternate-resume',
    state: {
      connectorId: 'generic-video',
      kind,
      rawTitle: 'Alternate source',
      url,
      progress: 0,
      paused: true,
      capturedAt: 0,
    },
    status: 'pending',
    attempts: 0,
    delivered: {},
    createdAt: 0,
  };
}

function sanitizeAlternateBase(raw: string, kind: MediaKind = 'movie'): string | undefined {
  if (typeof raw !== 'string' || !raw || raw.length > 2048) return undefined;
  return safeResumeUrl(baseEvent(raw.trim(), kind));
}

function canTimestamp(base: string, kind: MediaKind): boolean {
  const event = baseEvent(base, kind);
  event.startedOnly = true;
  event.state = { ...event.state, connectorId: 'youtube', position: 1 };
  const withTime = safeResumeUrl(event);
  return Boolean(withTime && withTime !== base);
}

function alternateResumeUrlRaw(base: string, seconds: number): string | undefined {
  const event = baseEvent(base, 'movie');
  event.startedOnly = true;
  event.state = { ...event.state, connectorId: 'youtube', position: seconds };
  return safeResumeUrl(event);
}

function readMapRecord(raw: unknown): AlternateResumeMap {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw))
    throw new Error('Invalid alternate resume data.');
  const row = raw as Partial<AlternateResumeMap>;
  if (
    typeof row.id !== 'string' ||
    !/^[A-Za-z0-9-]{1,64}$/.test(row.id) ||
    typeof row.workId !== 'string' ||
    !row.workId.trim() ||
    row.workId.length > 200 ||
    !KINDS.includes(row.kind as MediaKind) ||
    typeof row.label !== 'string' ||
    !row.label.trim() ||
    row.label.length > 100 ||
    !ALTERNATE_UNITS.includes(row.unit as AlternateUnit) ||
    typeof row.url !== 'string' ||
    !Number.isSafeInteger(row.updatedAt)
  )
    throw new Error('Invalid alternate resume data.');
  const url = sanitizeAlternateBase(row.url, row.kind as MediaKind);
  if (!url) throw new Error('Invalid alternate resume URL.');
  if (row.unit === 'seconds' && !canTimestamp(url, row.kind as MediaKind))
    throw new Error('Alternate resume URL does not support a timestamp.');
  return {
    id: row.id,
    workId: row.workId,
    kind: row.kind as MediaKind,
    label: row.label.trim(),
    url,
    unit: row.unit as AlternateUnit,
    updatedAt: row.updatedAt as number,
  };
}

export function alternateResumeMaps(raw: unknown): AlternateResumeMap[] {
  if (raw === undefined || raw === null) return [];
  if (typeof raw !== 'object' || Array.isArray(raw))
    throw new Error('Invalid alternate resume data.');
  const rows = Object.values(raw as Record<string, unknown>).map(readMapRecord);
  if (rows.length > MAX_MAPS) throw new Error('Alternate resume limit reached.');
  return rows;
}

function toStorage(rows: readonly AlternateResumeMap[]): Record<string, AlternateResumeMap> {
  return Object.fromEntries(rows.map((row) => [row.id, row]));
}

export async function readAlternateResumes(workId?: string): Promise<AlternateResumeMap[]> {
  const rows = alternateResumeMaps(await get(ALTERNATE_RESUME_KEY));
  return rows
    .filter((row) => workId === undefined || row.workId === workId)
    .sort((left, right) => right.updatedAt - left.updatedAt);
}

export async function saveAlternateResume(
  input: Omit<AlternateResumeMap, 'id' | 'updatedAt'> & { id?: string },
  now = Date.now,
): Promise<AlternateResumeMap> {
  const workId = typeof input.workId === 'string' ? input.workId.trim() : '';
  if (!workId || workId.length > 200) throw new Error('Invalid alternate resume work.');
  if (!KINDS.includes(input.kind)) throw new Error('Invalid alternate resume kind.');
  const label = typeof input.label === 'string' ? input.label.trim() : '';
  if (!label || label.length > 100) throw new Error('Invalid alternate source label.');
  if (!ALTERNATE_UNITS.includes(input.unit)) throw new Error('Invalid alternate resume unit.');
  const url = sanitizeAlternateBase(input.url, input.kind);
  if (!url) throw new Error('Invalid alternate resume URL.');
  if (input.unit === 'seconds' && !canTimestamp(url, input.kind))
    throw new Error('Alternate resume URL does not support a timestamp.');
  const id =
    input.id !== undefined && /^[A-Za-z0-9-]{1,64}$/.test(input.id)
      ? input.id
      : crypto.randomUUID();
  const record: AlternateResumeMap = {
    id,
    workId,
    kind: input.kind,
    label,
    url,
    unit: input.unit,
    updatedAt: now(),
  };
  await withStorageLock(ALTERNATE_RESUME_KEY, async () => {
    const rows = alternateResumeMaps(await get(ALTERNATE_RESUME_KEY)).filter(
      (row) => row.id !== id,
    );
    if (rows.length >= MAX_MAPS) throw new Error('Alternate resume limit reached.');
    await set(ALTERNATE_RESUME_KEY, toStorage([...rows, record]));
  });
  return record;
}

export async function removeAlternateResume(id: string): Promise<void> {
  if (typeof id !== 'string' || !id || id.length > 64)
    throw new Error('Invalid alternate resume id.');
  await withStorageLock(ALTERNATE_RESUME_KEY, async () => {
    const rows = alternateResumeMaps(await get(ALTERNATE_RESUME_KEY)).filter(
      (row) => row.id !== id,
    );
    await set(ALTERNATE_RESUME_KEY, toStorage(rows));
  });
}

/**
 * Resume a mapped alternate source. Only a matching media kind and an explicit seconds
 * equivalence add a timestamp; no implicit position conversion happens.
 */
export function alternateResumeUrl(
  mapping: AlternateResumeMap,
  event: ScrobbleEvent,
): string | undefined {
  if (!mapping || mapping.kind !== event.state.kind) return undefined;
  const base = sanitizeAlternateBase(mapping.url, mapping.kind);
  if (!base) return undefined;
  if (mapping.unit !== 'seconds') return base;
  const position = event.state.position;
  if (typeof position !== 'number' || !Number.isFinite(position) || position <= 0) return base;
  return alternateResumeUrlRaw(base, Math.floor(position)) ?? base;
}
