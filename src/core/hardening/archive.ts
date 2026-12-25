import type { ScrobbleEvent } from '../../types';
import { portableEvent } from '../backup';
import { backupFilenameStem } from '../export/backup-filename';
import { exportBackupParts } from '../export/backup-parts';
import { LocalExportStage } from '../export/local-stage';
import { safeText } from '../export/reader';
import { archivedReceiptRange } from '../ledger/backfill-records';
import { readRequest, type LedgerDatabase } from '../ledger/database';
import { triageAuditRange } from '../triage/records';
import { publishLedgerRevision } from '../ledger/revision';
import { digest, validateManifest } from './archive-manifest';
import type {
  ArchiveFile,
  ArchiveManifest,
  RestorePreview,
  RestoreSummary,
  StagedArchive,
} from './hardening-contract';
import { prefixRange, restorePrefix, type ScratchRegistry } from './scratch';

interface RestoreResult extends RestoreSummary {
  readonly revision?: number;
}

interface PreparedRow {
  readonly key: string;
  readonly event: ScrobbleEvent;
}

type StagedRow = PreparedRow & { readonly wasPresent: boolean };
const RESTORE_STORES = ['events', 'queue', 'receipts', 'sessions', 'meta'] as const;

function orderedSelection(manifest: ArchiveManifest, files: readonly ArchiveFile[]): ArchiveFile[] {
  const named = new Map<string, ArchiveFile>();
  for (const file of files) {
    if (named.has(file.filename)) throw new Error('Duplicate archive part filename.');
    named.set(file.filename, { ...file });
  }
  if (named.size !== manifest.parts.length) throw new Error('Missing or extra archive parts');
  return manifest.parts.map(({ filename }) => {
    const file = named.get(filename);
    if (!file) throw new Error('A required archive part filename is missing.');
    return file;
  });
}

/** Restoring an absent row must not reactivate detached delivery/session evidence for its ID. */
function checkPresence(tx: IDBTransaction, id: string, finish: (present: boolean) => void): void {
  readRequest(tx, tx.objectStore('events').getKey(id), (event) => {
    if (event !== undefined) {
      finish(true);
      return;
    }
    const meta = tx.objectStore('meta');
    const related = [
      tx.objectStore('queue').index('byEventId').getKey(id),
      tx.objectStore('receipts').index('byEventId').getKey(id),
      tx.objectStore('sessions').index('byOccurrence').getKey(id),
      meta.getKey(archivedReceiptRange(id)),
      meta.getKey(triageAuditRange(id)),
    ];
    let pending = related.length;
    let exists = false;
    for (const request of related) {
      readRequest(tx, request, (key) => {
        exists ||= key !== undefined;
        if (--pending !== 0) return;
        if (exists)
          throw new Error(
            'An archive ID conflicts with existing delivery or session state. Nothing was restored.',
          );
        finish(false);
      });
    }
  });
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function portableRows(raw: unknown, count: number, prefix: string): PreparedRow[] {
  if (
    !record(raw) ||
    raw.version !== 2 ||
    raw.credentialStoresIncluded !== false ||
    !record(raw.store) ||
    !Array.isArray(raw.store.history) ||
    raw.store.history.length !== count
  )
    throw new Error('Invalid portable multipart backup');
  return raw.store.history.map((value: unknown) => {
    const event = portableEvent(value);
    if (!event || safeText(event.id) !== event.id) throw new Error('Invalid portable occurrence');
    const clean = JSON.parse(
      JSON.stringify(event, (_key, field: unknown) =>
        typeof field === 'string' ? safeText(field) : field,
      ),
    ) as ScrobbleEvent;
    clean.attempts = 0;
    // Portable historical labels are not authoritative destination receipts.
    return { key: prefix + clean.id, event: clean };
  });
}

export function createArchiveOperations(database: LedgerDatabase, registry: ScratchRegistry) {
  async function exportArchive(signal: AbortSignal): Promise<StagedArchive> {
    const stage = new LocalExportStage(
      backupFilenameStem(),
      'application/json',
      signal,
      true,
      registry,
    );
    await exportBackupParts(database, stage, signal);
    return {
      manifest: stage.archiveManifest(),
      async part(index) {
        const descriptor = stage.list().find((part) => part.index === index);
        if (!descriptor) throw new Error('Unknown archive part');
        return { filename: descriptor.filename, blob: await stage.part(index) };
      },
      dispose: () => stage.abort(),
    };
  }

  async function stage(
    input: ArchiveManifest,
    files: readonly ArchiveFile[],
    signal: AbortSignal,
    arbitrarySelectionOrder: boolean,
  ): Promise<RestorePreview> {
    signal.throwIfAborted();
    const manifest = structuredClone(input);
    await validateManifest(manifest);
    signal.throwIfAborted();
    const ordered = arbitrarySelectionOrder
      ? orderedSelection(manifest, files)
      : files.map((file) => ({ ...file }));
    if (ordered.length !== manifest.parts.length) throw new Error('Missing or extra archive parts');
    const owned = await registry.hold();
    const prefix = restorePrefix(owned.name);
    const remove = () => owned.dispose().catch(() => {});
    let existing = 0;
    try {
      for (const [index, descriptor] of manifest.parts.entries()) {
        signal.throwIfAborted();
        await owned.renew();
        signal.throwIfAborted();
        const file = ordered[index];
        if (
          !file ||
          file.filename !== descriptor.filename ||
          !(file.blob instanceof Blob) ||
          file.blob.size !== descriptor.bytes
        )
          throw new Error('Archive part order, name or length mismatch');
        const bytes = await file.blob.arrayBuffer();
        signal.throwIfAborted();
        const actualDigest = await digest(bytes);
        signal.throwIfAborted();
        if (actualDigest !== descriptor.sha256) throw new Error('Archive part digest mismatch');
        const raw: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
        const rows = portableRows(raw, descriptor.occurrenceCount, prefix);
        signal.throwIfAborted();
        existing += await database.transact<number>(RESTORE_STORES, 'readwrite', (tx, finish) => {
          const meta = tx.objectStore('meta');
          let matches = 0;
          const next = (i: number) => {
            signal.throwIfAborted();
            const row = rows[i];
            if (!row) {
              finish(matches);
              return;
            }
            checkPresence(tx, row.event.id, (wasPresent) => {
              signal.throwIfAborted();
              if (wasPresent) matches++;
              // add, not put: duplicate IDs across any parts abort staging.
              meta.add({ ...row, wasPresent } satisfies StagedRow);
              next(i + 1);
            });
          };
          next(0);
        });
      }
      signal.throwIfAborted();
    } catch (error) {
      await remove();
      throw error;
    }

    async function apply(commitSignal: AbortSignal): Promise<RestoreSummary> {
      commitSignal.throwIfAborted();
      await owned.renew();
      const result = await database.transact<RestoreResult>(
        RESTORE_STORES,
        'readwrite',
        (tx, finish) => {
          commitSignal.throwIfAborted();
          const abort = () => {
            try {
              tx.abort();
            } catch {
              // The transaction may already have committed.
            }
          };
          commitSignal.addEventListener('abort', abort, { once: true });
          const detach = () => commitSignal.removeEventListener('abort', abort);
          tx.addEventListener('complete', detach, { once: true });
          tx.addEventListener('abort', detach, { once: true });
          const meta = tx.objectStore('meta');
          const events = tx.objectStore('events');
          let inserted = 0;
          let existing = 0;
          readRequest(tx, meta.get('migrationVersion'), (marker) => {
            if (marker?.value !== 1) throw new Error('Ledger migration not committed');
            readRequest(tx, meta.openCursor(prefixRange(prefix)), (cursor) => {
              commitSignal.throwIfAborted();
              if (!cursor) {
                if (inserted + existing !== manifest.occurrenceCount)
                  throw new Error('Staged archive count changed');
                if (!inserted) {
                  finish({ inserted, existing });
                  return;
                }
                readRequest(tx, meta.get('revision'), (row) => {
                  commitSignal.throwIfAborted();
                  const revision = (row?.value ?? 0) + 1;
                  meta.put({ key: 'revision', value: revision });
                  finish({ inserted, existing, revision });
                });
                return;
              }
              const row = cursor.value as StagedRow;
              checkPresence(tx, row.event.id, (present) => {
                commitSignal.throwIfAborted();
                if (present !== row.wasPresent)
                  throw new Error('History changed since the preview. Nothing was restored.');
                if (present) existing++;
                else {
                  events.add(row.event);
                  inserted++;
                }
                cursor.continue();
              });
            });
          });
        },
      );
      if (result.revision !== undefined) {
        await publishLedgerRevision(result.revision).catch(() => {});
      }
      return { inserted: result.inserted, existing: result.existing };
    }

    let unavailable = false;
    let operation: Promise<RestoreSummary> | undefined;
    let disposal: Promise<void> | undefined;
    return {
      summary: Object.freeze({
        parts: manifest.parts.length,
        newEntries: manifest.occurrenceCount - existing,
        existing,
      }),
      commit(commitSignal) {
        if (unavailable)
          return Promise.reject(new Error('Restore preview is no longer available.'));
        unavailable = true;
        operation = apply(commitSignal).finally(remove);
        return operation;
      },
      dispose() {
        unavailable = true;
        return (disposal ??= operation
          ? operation.then(
              () => {},
              () => {},
            )
          : remove());
      },
    };
  }

  async function previewArchiveRestore(
    input: ArchiveManifest,
    files: readonly ArchiveFile[],
    signal: AbortSignal,
  ): Promise<RestorePreview> {
    return stage(input, files, signal, true);
  }

  async function restoreArchive(
    input: ArchiveManifest,
    files: readonly ArchiveFile[],
    signal: AbortSignal,
  ): Promise<RestoreSummary> {
    return (await stage(input, files, signal, false)).commit(signal);
  }

  return { exportArchive, previewArchiveRestore, restoreArchive };
}
