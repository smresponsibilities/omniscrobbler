import { browser } from 'wxt/browser';
import { capHistory } from './history';
import type { ScrobbleEvent } from '../types';

/** Envelope version. Bump when the storage layout itself changes, per ARCHITECTURE.md section 9. */
export const BACKUP_VERSION = 1;

export interface BackupFile {
  version: number;
  exportedAt: number;
  /** The full browser.storage.local contents under their own keys. */
  store: Record<string, unknown>;
}

export async function exportStore(): Promise<BackupFile> {
  return {
    version: BACKUP_VERSION,
    exportedAt: Date.now(),
    store: await browser.storage.local.get(null),
  };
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
  const text = String(value);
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

function isValidEvent(entry: unknown): entry is ScrobbleEvent {
  if (typeof entry !== 'object' || entry === null) return false;
  const e = entry as Partial<ScrobbleEvent>;
  return (
    typeof e.id === 'string' &&
    e.id.length > 0 &&
    typeof e.state === 'object' &&
    e.state !== null &&
    typeof e.status === 'string'
  );
}

/**
 * Merge an imported backup into the current store. Event arrays (queue, history) merge by
 * ScrobbleEvent.id so a re-import never duplicates and never drops local-only entries;
 * every other key fills in only when absent locally, so a newer local value always wins.
 * Throws on an unsupported envelope version — nothing is written in that case.
 */
export async function importStore(backup: BackupFile): Promise<void> {
  if (backup.version !== BACKUP_VERSION) {
    throw new Error(`Unsupported backup version: ${String(backup.version)}`);
  }
  for (const [key, imported] of Object.entries(backup.store)) {
    const local = await browser.storage.local.get(key);
    if (!(key in local)) {
      let toSet = imported;
      if (key === 'history' && Array.isArray(imported)) {
        toSet = capHistory(imported.filter(isValidEvent));
      } else if (key === 'queue' && Array.isArray(imported)) {
        toSet = imported.filter(isValidEvent);
      }
      await browser.storage.local.set({ [key]: toSet });
      continue;
    }
    const existing = local[key];
    if (Array.isArray(imported) && Array.isArray(existing)) {
      if (key === 'history' || key === 'queue') {
        const validImported = imported.filter(isValidEvent);
        const seen = new Set(
          existing
            .filter(
              (entry): entry is { id: string } =>
                typeof entry === 'object' && entry !== null && 'id' in entry,
            )
            .map((entry) => entry.id),
        );
        const added = validImported.filter((e) => !seen.has(e.id));
        let merged: ScrobbleEvent[] = [...(existing as ScrobbleEvent[]), ...added];
        if (key === 'history') {
          merged = capHistory(merged);
        }
        if (added.length > 0 || merged.length !== existing.length) {
          await browser.storage.local.set({ [key]: merged });
        }
      } else if (
        imported.every((entry) => typeof entry === 'object' && entry !== null && 'id' in entry)
      ) {
        // ponytail: O(N + M) set-based dedup per import; history capped at HISTORY_LIMIT per ARCHITECTURE.md section 9.
        const seen = new Set(existing.map((entry) => (entry as { id: string }).id));
        const added = imported.filter((e) => !seen.has((e as { id: string }).id));
        const merged = [...existing, ...added];
        if (added.length > 0 || merged.length !== existing.length) {
          await browser.storage.local.set({ [key]: merged });
        }
      }
    }
  }
}
