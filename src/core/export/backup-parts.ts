import { BACKUP_VERSION, portableEvent } from '../backup';
import type { LedgerDatabase } from '../ledger/database';
import { scanHistory, selection, streamRevision } from './reader';
import { portableText } from '../portable-history-fields';
import type { LocalExportStage } from './local-stage';
import type { StreamManifest } from './streaming-contract';

const MAX_PART_BYTES = 8 * 1024 * 1024;
const MAX_PART_EVENTS = 1000;
const encoder = new TextEncoder();

/** Each part is a valid version-2 backup accepted by the existing bounded importer. */
export async function exportBackupParts(
  database: LedgerDatabase,
  stage: LocalExportStage,
  signal: AbortSignal,
): Promise<StreamManifest> {
  const settings = selection({ signal });
  const revision = await streamRevision(database);
  const prefix =
    JSON.stringify({
      version: BACKUP_VERSION,
      exportedAt: Date.now(),
      credentialStoresIncluded: false,
    }).slice(0, -1) + ',"store":{"history":[';
  const suffix = ']}}';
  const overhead = encoder.encode(prefix + suffix).byteLength;
  let bytes = overhead;
  let records: string[] = [];
  let occurrenceCount = 0;
  let deliveryCount = 0;
  let skippedMalformed = 0;
  const flush = async () => {
    signal.throwIfAborted();
    const blob = new Blob([prefix, records.join(','), suffix], { type: 'application/json' });
    await stage.writeArchivePart(blob, records.length);
    records = [];
    bytes = overhead;
  };
  try {
    for await (const row of scanHistory(database, settings, revision)) {
      if (row.kind === 'malformed') {
        skippedMalformed++;
        continue;
      }
      const portable = portableEvent(row.source);
      if (!portable) {
        skippedMalformed++;
        continue;
      }
      // A portable restore preserves historical labels but never active retry/claim state.
      portable.attempts = 0;
      const text = JSON.stringify(portable, (_key, value: unknown) =>
        typeof value === 'string' ? portableText(value) : value,
      );
      const size = encoder.encode(text).byteLength;
      if (size + overhead > MAX_PART_BYTES) {
        skippedMalformed++;
        continue;
      }
      if (records.length >= MAX_PART_EVENTS || bytes + size + 1 > MAX_PART_BYTES) await flush();
      bytes += size + (records.length ? 1 : 0);
      records.push(text);
      occurrenceCount++;
      deliveryCount += row.value.deliveries.length;
    }
    if (records.length || !occurrenceCount) await flush();
    await stage.prepare();
    signal.throwIfAborted();
    if ((await streamRevision(database)) !== revision)
      throw new Error('History changed before archive completion');
    const manifest: StreamManifest = {
      schemaVersion: 1,
      occurrenceCount,
      deliveryCount,
      skippedMalformed,
    };
    await stage.commit(manifest);
    return manifest;
  } catch (error) {
    await stage.abort();
    throw error;
  }
}
