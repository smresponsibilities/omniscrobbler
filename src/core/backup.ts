import { browser } from 'wxt/browser';
import { isManualHistoryRecord, portableManualHistoryRecord } from './manual-history-record';
import { applicationLedger, historySnapshot, usesLedger } from './ledger/runtime';
import type { LegacyLedgerSnapshot } from './ledger/ledger';
import { capHistory } from './history';
import { isPortableOccurrenceId, portableMediaUrl } from './portable-history-fields';
import { validatedDestinationUnits } from './unit-rules';
import { getMany, update } from './storage';
import type { MediaKind, MediaState, ResolvedMedia, ScrobbleEvent } from '../types';

export const BACKUP_VERSION = 2;
export const MAX_IMPORT_BYTES = 64 * 1024 * 1024;
const MAX_IMPORT_EVENTS = 25_000;
// Conservative history-only budget; other storage keys consume quota too.
const MAX_HISTORY_BYTES = 8 * 1024 * 1024;

function jsonBytes(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value)).byteLength;
}

export interface BackupFile {
  version: number;
  exportedAt: number;
  /** Portable history only. Version 1 may contain legacy storage keys, which are ignored. */
  store: Record<string, unknown>;
  credentialStoresIncluded?: false;
  skippedRecords?: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isKind(value: unknown): value is MediaKind {
  return (
    value === 'movie' ||
    value === 'show' ||
    value === 'anime' ||
    value === 'manga' ||
    value === 'novel'
  );
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function timestamp(value: unknown): value is number {
  return finite(value) && value >= 0 && value <= 8.64e15;
}

function textField(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max;
}

function portableState(value: unknown): MediaState | undefined {
  if (!isRecord(value)) return undefined;
  const url = portableMediaUrl(value.url);
  if (
    !url ||
    !isKind(value.kind) ||
    !textField(value.rawTitle, 4096) ||
    !textField(value.connectorId, 128) ||
    !finite(value.progress) ||
    value.progress < 0 ||
    value.progress > 1.05 ||
    typeof value.paused !== 'boolean' ||
    !timestamp(value.capturedAt)
  ) {
    return undefined;
  }
  const state: MediaState = {
    connectorId: value.connectorId,
    kind: value.kind,
    url,
    rawTitle: value.rawTitle,
    // Older players sometimes report a small overshoot at the end of playback.
    progress: Math.min(1, value.progress),
    paused: value.paused,
    capturedAt: value.capturedAt,
  };
  const keys = ['season', 'episode', 'chapter', 'volume', 'year', 'position', 'duration'] as const;
  for (const key of keys) {
    const field = value[key];
    if (finite(field) && field >= 0) state[key] = field;
  }
  if (
    state.connectorId === 'mangadex' &&
    state.kind === 'manga' &&
    typeof value.mangaSeriesId === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value.mangaSeriesId)
  )
    state.mangaSeriesId = value.mangaSeriesId.toLowerCase();
  if (textField(value.creator, 4096)) state.creator = value.creator;
  if (value.live === true && state.duration === undefined && state.progress === 0)
    state.live = true;
  return state;
}

function portableResolution(value: unknown): ResolvedMedia | undefined {
  if (!isRecord(value) || !isRecord(value.ids)) return undefined;
  const { kind, title, confidence, source } = value;
  if (
    !isKind(kind) ||
    !textField(title, 4096) ||
    !finite(confidence) ||
    confidence < 0 ||
    confidence > 1 ||
    (source !== 'cache' &&
      source !== 'alias' &&
      source !== 'search' &&
      source !== 'user' &&
      source !== 'llm')
  ) {
    return undefined;
  }
  const ids: ResolvedMedia['ids'] = {};
  const keys = [
    'tmdb',
    'imdb',
    'tvdb',
    'trakt',
    'simkl',
    'anilist',
    'mal',
    'kitsu',
    'mangadex',
    'neodb',
    'hardcover',
  ] as const;
  for (const key of keys) {
    const field = value.ids[key];
    if (textField(field, 256) || (finite(field) && field >= 0)) ids[key] = field;
  }
  const resolved: ResolvedMedia = { kind, title, ids, confidence, source };
  if (finite(value.year) && value.year >= 0) resolved.year = value.year;
  return resolved;
}

export function portableEvent(value: unknown): ScrobbleEvent | undefined {
  if (isManualHistoryRecord(value)) return portableManualHistoryRecord(value);
  if (!isRecord(value) || !isPortableOccurrenceId(value.id) || !timestamp(value.createdAt)) {
    return undefined;
  }
  const state = portableState(value.state);
  if (!state) return undefined;
  const status = value.status;
  if (
    status !== 'pending' &&
    status !== 'queued' &&
    status !== 'needs-confirmation' &&
    status !== 'sent' &&
    status !== 'failed'
  ) {
    return undefined;
  }
  const delivered: ScrobbleEvent['delivered'] = {};
  if (isRecord(value.delivered)) {
    for (const [key, result] of Object.entries(value.delivered)) {
      if (
        /^[a-z][a-z0-9-]{0,63}$/.test(key) &&
        (result === 'ok' || result === 'failed' || result === 'uncertain' || result === 'inflight')
      ) {
        delivered[key] = result === 'inflight' ? 'uncertain' : result;
      }
    }
  }
  const event: ScrobbleEvent = {
    id: value.id,
    state,
    createdAt: value.createdAt,
    status: status === 'queued' || status === 'needs-confirmation' ? 'pending' : status,
    attempts: finite(value.attempts) && value.attempts >= 0 ? Math.floor(value.attempts) : 0,
    delivered,
  };
  const resolved = portableResolution(value.resolved);
  if (resolved) event.resolved = resolved;
  if (value.corrected === true) event.corrected = true;
  if (value.startedOnly === true) event.startedOnly = true;
  if (value.localReread === true) event.localReread = true;
  if (value.alternateRelease === true) event.alternateRelease = true;
  // Imported history is inert. Never recreate a pending review or lookup from a backup.
  if (
    value.releaseReview === 'unreviewed' ||
    value.releaseReview === 'kept-local' ||
    value.releaseReview === 'review-match'
  )
    event.releaseReview = 'kept-local';
  if (isRecord(value.capturedUnit)) {
    const unit: NonNullable<ScrobbleEvent['capturedUnit']> = {};
    for (const field of ['season', 'episode', 'chapter'] as const) {
      const raw = value.capturedUnit[field];
      if (finite(raw) && raw >= 0) unit[field] = raw;
    }
    event.capturedUnit = unit;
  }
  try {
    const units = validatedDestinationUnits(value.destinationUnits, state.kind);
    if (units) event.destinationUnits = units;
  } catch {
    return undefined;
  }
  if (textField(value.reviewTitle, 500)) event.reviewTitle = value.reviewTitle;
  // Arbitrary backend errors can contain request URLs or credentials.
  if (value.lastError === 'Cancelled by user') event.lastError = value.lastError;
  return event;
}

function mergePortable(store: Record<string, unknown>) {
  const records = new Map<string, ScrobbleEvent>();
  let skipped = 0;
  // Queue may contain successful delivery markers not yet reflected in history. Preserve them
  // as historical labels, never as active delivery jobs. History wins for metadata and status.
  for (const key of ['queue', 'history']) {
    const entries = store[key];
    if (!Array.isArray(entries)) continue;
    for (const raw of entries) {
      const event = portableEvent(raw);
      if (!event) {
        skipped++;
        continue;
      }
      const prior = records.get(event.id);
      if (prior && !isManualHistoryRecord(event)) {
        for (const [backend, result] of Object.entries(prior.delivered)) {
          if (
            result === 'ok' ||
            (result === 'uncertain' && event.delivered[backend] !== 'ok') ||
            event.delivered[backend] === undefined
          ) {
            event.delivered[backend] = result;
          }
        }
      }
      records.set(event.id, event);
    }
  }
  return { records: [...records.values()], skipped };
}

export async function exportStore(): Promise<BackupFile> {
  const stored = usesLedger()
    ? { history: await historySnapshot(await applicationLedger()) }
    : await getMany(['history', 'queue'] as const);
  const { records, skipped } = mergePortable(stored);
  return {
    version: BACKUP_VERSION,
    exportedAt: Date.now(),
    credentialStoresIncluded: false,
    skippedRecords: skipped,
    store: { history: records.sort((a, b) => a.createdAt - b.createdAt) },
  };
}

interface LegacyHistoryRecovery extends BackupFile {
  store: { history: ScrobbleEvent[] };
  skippedRecords: number;
}

/**
 * Read the original migration source without opening the failed ledger, removing data, or
 * inheriting unfrozen dispatch intent. Produce only a bounded, restorable v2 History file.
 */
export async function exportLegacyHistoryRecovery(): Promise<LegacyHistoryRecovery> {
  // The normal storage adapter redirects these keys into the very ledger that failed.
  const source = (await browser.storage.local.get(['history', 'queue'])) as Pick<
    LegacyLedgerSnapshot,
    'history' | 'queue'
  >;
  const inputs = [source.history, source.queue];
  if (inputs.some((value) => value !== undefined && !Array.isArray(value)))
    throw new Error(
      'This legacy History format cannot be safely recovered. Keep the original profile.',
    );
  if (inputs.reduce((count, value) => count + (value?.length ?? 0), 0) > MAX_IMPORT_EVENTS)
    throw new Error('Legacy History exceeds the recovery limit. Keep the original profile.');
  const { records, skipped } = mergePortable(source);
  if (!records.length)
    throw new Error(
      'No portable legacy History entries could be recovered. Keep the original profile.',
    );
  for (const row of records) row.attempts = 0;
  const backup: LegacyHistoryRecovery = {
    version: BACKUP_VERSION,
    exportedAt: Date.now(),
    credentialStoresIncluded: false,
    skippedRecords: skipped,
    store: { history: records.sort((a, b) => a.createdAt - b.createdAt) },
  };
  if (jsonBytes(backup) > MAX_IMPORT_BYTES)
    throw new Error(
      'Legacy History exceeds the recovery file size limit. Keep the original profile.',
    );
  return backup;
}

/** One CSV column per field a spreadsheet user would want. */
const CSV_COLUMNS = [
  'id',
  'kind',
  'title',
  'creator',
  'season',
  'episode',
  'chapter',
  'progress',
  'status',
  'resolved_title',
  'resolved_ids',
  'created_at',
] as const;

/** RFC 4180 quoting: wrap when the value contains a delimiter, quote, or newline. */
function csvCell(value: unknown): string {
  if (value === undefined || value === null) return '';
  let text = String(value);
  // Spreadsheet programs may interpret leading operators (including after whitespace) as formulas.
  if (typeof value === 'string' && /^\s*[=+\-@]|^[\t\r\n]/.test(text)) text = "'" + text;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/**
 * The local log as CSV, for the spreadsheet and script users a JSON envelope does not serve
 * (Pano Scrobbler's CSV/JSONL export, CS-071). The event id is the first column so a re-export
 * can be de-duplicated on it.
 */
export function toCsv(events: readonly ScrobbleEvent[]): string {
  const rows = events.map((event) =>
    [
      event.id,
      event.state.kind,
      event.state.rawTitle,
      event.state.creator,
      event.state.season,
      event.state.episode,
      event.state.chapter,
      event.state.progress,
      event.status,
      event.resolved?.title,
      event.resolved
        ? Object.entries(event.resolved.ids)
            .map(([k, v]) => `${k}:${v}`)
            .join(' ')
        : '',
      new Date(event.createdAt).toISOString(),
    ]
      .map(csvCell)
      .join(','),
  );
  return [CSV_COLUMNS.join(','), ...rows].join('\n');
}

export interface ImportResult {
  added: number;
  skipped: number;
  outsideLimit: number;
}

function prepareBackup(backup: unknown) {
  if (!isRecord(backup) || (backup.version !== 1 && backup.version !== BACKUP_VERSION)) {
    throw new Error('Unsupported backup version');
  }
  if (!isRecord(backup.store)) throw new Error('Invalid backup store');
  const portable: Record<string, unknown> =
    backup.version === 1 ? backup.store : { history: backup.store.history };
  const count =
    (Array.isArray(portable.history) ? portable.history.length : 0) +
    (Array.isArray(portable.queue) ? portable.queue.length : 0);
  if (count > MAX_IMPORT_EVENTS) throw new Error('Backup exceeds the 25,000 record limit.');
  if (jsonBytes(backup) > MAX_IMPORT_BYTES) {
    throw new Error('Backup exceeds the 64 MiB import limit.');
  }
  return mergePortable(portable);
}

export interface BackupFileReview {
  readonly newEntries: number;
  readonly existing: number;
  readonly skipped: number;
  commit(): Promise<number>;
}

/** File selection reads and validates; only a single explicit confirmation can write. */
export async function reviewBackupFile(backup: unknown): Promise<BackupFileReview> {
  const { records, skipped } = prepareBackup(backup);
  const ledger = await applicationLedger();
  const present = await ledger.reviewImportPresence(records.map((row) => row.id));
  let used = false;
  return {
    newEntries: records.length - present.size,
    existing: present.size,
    skipped,
    async commit() {
      if (used) throw new Error('File preview is no longer available.');
      used = true;
      try {
        return await ledger.importHistory(records, present);
      } catch (cause) {
        throw restoreFailure(cause);
      }
    },
  };
}

/** Import history only. Legacy settings, credentials, aliases and live queue state are ignored. */
export async function importStore(backup: BackupFile): Promise<ImportResult> {
  const { records, skipped } = prepareBackup(backup);
  const result: ImportResult = { added: 0, skipped, outsideLimit: 0 };
  if (records.length === 0) return result;
  try {
    if (usesLedger()) {
      result.added = await (await applicationLedger()).importHistory(records);
      return result;
    }
    await update('history', (current) => {
      const local = current ?? [];
      const map = new Map(local.map((event) => [event.id, event]));
      for (const event of records) {
        // Imported unscoped flags cannot override an existing local record or its delivery state.
        if (!map.has(event.id)) map.set(event.id, event);
      }
      const merged = [...map.values()].sort((a, b) => a.createdAt - b.createdAt);
      const retained = capHistory(merged);
      if (jsonBytes(retained) > MAX_HISTORY_BYTES) {
        throw new Error(
          'Imported history exceeds the 8 MiB storage budget. Keep the original file.',
        );
      }
      const localIds = new Set(local.map((event) => event.id));
      result.added = retained.filter((event) => !localIds.has(event.id)).length;
      result.outsideLimit = merged.length - retained.length;
      return retained;
    });
  } catch (cause) {
    throw restoreFailure(cause);
  }
  return result;
}

function restoreFailure(cause: unknown): unknown {
  const name = isRecord(cause) && typeof cause.name === 'string' ? cause.name : '';
  const message =
    typeof cause === 'string'
      ? cause
      : isRecord(cause) && typeof cause.message === 'string'
        ? cause.message
        : '';
  const quotaError = /quota/i.test(name) || /quota/i.test(message);
  if (quotaError) {
    return new Error('Not enough storage to import this backup. Keep the original file.');
  }
  return cause;
}
