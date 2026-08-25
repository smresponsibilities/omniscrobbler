import { browser } from 'wxt/browser';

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
      await browser.storage.local.set({ [key]: imported });
      continue;
    }
    const existing = local[key];
    if (
      Array.isArray(imported) &&
      Array.isArray(existing) &&
      imported.every((entry) => typeof entry === 'object' && entry !== null && 'id' in entry)
    ) {
      // ponytail: linear scan per import; index by id if history approaches the ~5k cap.
      const seen = new Set(existing.map((entry) => (entry as { id: string }).id));
      const merged = [...existing, ...imported.filter((e) => !seen.has((e as { id: string }).id))];
      if (merged.length !== existing.length) {
        await browser.storage.local.set({ [key]: merged });
      }
    }
  }
}
