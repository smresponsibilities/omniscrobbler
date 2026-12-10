import type {
  ExportSink,
  PortableOccurrence,
  StreamFormat,
  StreamManifest,
  StreamOptions,
  StreamRecord,
} from './streaming-contract';
import type { LedgerDatabase } from '../ledger/database';
import { scanHistory, selection, streamRevision } from './reader';

const CSV_HEADER =
  'id,created_at,kind,title,url,creator,season,episode,chapter,volume,progress,started_only,deliveries\r\n';

function csvCell(value: string | number | undefined): string {
  if (value === undefined) return '';
  let text = String(value);
  if (typeof value === 'string' && /^\s*[=+\-@]|^[\t\r\n]/.test(text)) text = "'" + text;
  return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
}

function csvRow(row: PortableOccurrence): string {
  return (
    [
      row.id,
      new Date(row.createdAt).toISOString(),
      row.kind,
      row.title,
      row.url,
      row.creator,
      row.season,
      row.episode,
      row.chapter,
      row.volume,
      row.progress,
      row.startedOnly ? 1 : 0,
      JSON.stringify(row.deliveries),
    ]
      .map(csvCell)
      .join(',') + '\r\n'
  );
}

export async function* streamOccurrences(
  database: LedgerDatabase,
  options: StreamOptions = {},
): AsyncGenerator<StreamRecord> {
  const settings = selection(options);
  settings.signal?.throwIfAborted();
  const revision = await streamRevision(database);
  let occurrenceCount = 0;
  let deliveryCount = 0;
  let skippedMalformed = 0;
  for await (const row of scanHistory(database, settings, revision)) {
    if (row.kind === 'malformed') {
      skippedMalformed++;
      continue;
    }
    occurrenceCount++;
    deliveryCount += row.value.deliveries.length;
    yield { type: 'occurrence', value: row.value };
  }
  settings.signal?.throwIfAborted();
  yield {
    type: 'complete',
    manifest: { schemaVersion: 1, occurrenceCount, deliveryCount, skippedMalformed },
  };
  // A consumer may await its final write before requesting iterator completion.
  settings.signal?.throwIfAborted();
  if ((await streamRevision(database)) !== revision)
    throw new Error('History changed before export completion');
}

/** Await every write; the caller owns staging, and only successful completion can publish. */
export async function exportHistory(
  database: LedgerDatabase,
  format: StreamFormat,
  sink: ExportSink,
  options: StreamOptions = {},
): Promise<StreamManifest> {
  const encoder = new TextEncoder();
  let manifest: StreamManifest | undefined;
  let started = false;
  let first = true;
  const write = async (text: string) => {
    options.signal?.throwIfAborted();
    await sink.write(encoder.encode(text));
    options.signal?.throwIfAborted();
  };
  try {
    if (!['ndjson', 'json', 'csv'].includes(format)) throw new Error('Unknown export format');
    options.signal?.throwIfAborted();
    const revision = await streamRevision(database);
    for await (const record of streamOccurrences(database, options)) {
      if (!started) {
        if (format === 'json') await write('{"occurrences":[');
        if (format === 'csv') await write(CSV_HEADER);
        started = true;
      }
      if (record.type === 'occurrence') {
        if (format === 'ndjson') await write(JSON.stringify(record) + '\n');
        else if (format === 'csv') await write(csvRow(record.value));
        else await write((first ? '' : ',') + JSON.stringify(record.value));
        first = false;
        continue;
      }
      manifest = record.manifest;
      if (format === 'ndjson') await write(JSON.stringify(record) + '\n');
      if (format === 'json') await write('],"manifest":' + JSON.stringify(manifest) + '}');
    }
    if (!manifest) throw new Error('Missing terminal export manifest');
    await sink.prepare?.();
    options.signal?.throwIfAborted();
    if ((await streamRevision(database)) !== revision)
      throw new Error('History changed before publication');
    options.signal?.throwIfAborted();
    await sink.commit(manifest);
    return manifest;
  } catch (error) {
    await sink.abort();
    throw error;
  }
}

export { analyzeHistory } from './analytics';
