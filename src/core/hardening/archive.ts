import type { ScrobbleEvent } from '../../types';
import { portableEvent } from '../backup';
import { exportBackupParts } from '../export/backup-parts';
import { LocalExportStage } from '../export/local-stage';
import { safeText } from '../export/reader';
import { readRequest, type LedgerDatabase } from '../ledger/database';
import { prepareMigration, type LedgerReceipt } from '../ledger/ledger';
import { publishLedgerRevision } from '../ledger/revision';
import { digest, validateManifest } from './archive-manifest';
import type { ArchiveFile, ArchiveManifest, StagedArchive } from './hardening-contract';
import { prefixRange, restorePrefix, type ScratchRegistry } from './scratch';

interface RestoreResult {
  readonly inserted: number;
  readonly existing: number;
  readonly revision?: number;
}

interface PreparedRow {
  readonly key: string;
  readonly event: ScrobbleEvent;
  readonly receipts: readonly LedgerReceipt[];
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
    const prepared = prepareMigration({ history: [clean] });
    const row = prepared.events[0];
    if (!row) throw new Error('Invalid prepared occurrence');
    return { key: prefix + row.id, event: row, receipts: prepared.receipts };
  });
}

export function createArchiveOperations(database: LedgerDatabase, registry: ScratchRegistry) {
  async function exportArchive(signal: AbortSignal): Promise<StagedArchive> {
    const stage = new LocalExportStage(
      'omniscrobbler-backup',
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

  async function restoreArchive(
    input: ArchiveManifest,
    files: readonly ArchiveFile[],
    signal: AbortSignal,
  ): Promise<{ inserted: number; existing: number }> {
    signal.throwIfAborted();
    const manifest = structuredClone(input);
    await validateManifest(manifest);
    const ordered = files.map((file) => ({ ...file }));
    if (ordered.length !== manifest.parts.length) throw new Error('Missing or extra archive parts');
    const owned = await registry.hold();
    const prefix = restorePrefix(owned.name);
    try {
      for (const [index, descriptor] of manifest.parts.entries()) {
        signal.throwIfAborted();
        await owned.renew();
        const file = ordered[index];
        if (
          !file ||
          file.filename !== descriptor.filename ||
          !(file.blob instanceof Blob) ||
          file.blob.size !== descriptor.bytes
        )
          throw new Error('Archive part order, name or length mismatch');
        const bytes = await file.blob.arrayBuffer();
        if ((await digest(bytes)) !== descriptor.sha256)
          throw new Error('Archive part digest mismatch');
        const raw: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
        const rows = portableRows(raw, descriptor.occurrenceCount, prefix);
        signal.throwIfAborted();
        await database.transact(['meta'], 'readwrite', (tx, finish) => {
          // add, not put: duplicate IDs across any parts abort staging.
          for (const row of rows) tx.objectStore('meta').add(row);
          finish(undefined);
        });
      }
      signal.throwIfAborted();
      await owned.renew();
      const result = await database.transact<RestoreResult>(
        ['events', 'receipts', 'meta'],
        'readwrite',
        (tx, finish) => {
          signal.throwIfAborted();
          const abort = () => {
            try {
              tx.abort();
            } catch {
              // The transaction may already have committed.
            }
          };
          signal.addEventListener('abort', abort, { once: true });
          const detach = () => signal.removeEventListener('abort', abort);
          tx.addEventListener('complete', detach, { once: true });
          tx.addEventListener('abort', detach, { once: true });
          const meta = tx.objectStore('meta');
          const events = tx.objectStore('events');
          const receipts = tx.objectStore('receipts');
          let inserted = 0;
          let existing = 0;
          readRequest(tx, meta.get('migrationVersion'), (marker) => {
            if (marker?.value !== 1) throw new Error('Ledger migration not committed');
            readRequest(tx, meta.openCursor(prefixRange(prefix)), (cursor) => {
              signal.throwIfAborted();
              if (!cursor) {
                if (inserted + existing !== manifest.occurrenceCount)
                  throw new Error('Staged archive count changed');
                if (!inserted) {
                  finish({ inserted, existing });
                  return;
                }
                readRequest(tx, meta.get('revision'), (row) => {
                  signal.throwIfAborted();
                  const revision = (row?.value ?? 0) + 1;
                  meta.put({ key: 'revision', value: revision });
                  finish({ inserted, existing, revision });
                });
                return;
              }
              const row = cursor.value as PreparedRow;
              readRequest(tx, events.get(row.event.id), (prior) => {
                signal.throwIfAborted();
                if (prior) existing++;
                else {
                  events.add(row.event);
                  for (const receipt of row.receipts) receipts.add(receipt);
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
    } finally {
      // A blocked cleanup leaves a durable tombstone for the next sweep.
      await owned.dispose().catch(() => {});
    }
  }

  return { exportArchive, restoreArchive };
}
