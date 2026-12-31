<script lang="ts">
import { MAX_IMPORT_BYTES, reviewBackupFile, type BackupFileReview } from '../../core/backup';
import { createHardeningEngine } from '../../core/hardening/engine';
import { SCRATCH_TTL } from '../../core/hardening/scratch';
import type { ArchiveManifest, RestorePreview } from '../../core/hardening/hardening-contract';
import {
  applicationLedger,
  applicationLedgerDatabase,
  historySnapshot,
} from '../../core/ledger/runtime';
import {
  letterboxdFiles,
  letterboxdHistory,
  type LetterboxdPart,
} from '../../core/letterboxd-export';
import { exportHistory } from '../../core/export/streaming';
import { readJournal } from '../../core/journal';
import { exportGoodreads, exportMalProgress } from '../../core/tracker-portable-export';
import { backupFilenameStem } from '../../core/export/backup-filename';
import { exportBackupParts } from '../../core/export/backup-parts';
import { LocalExportStage, type StagedPart } from '../../core/export/local-stage';
import type { StreamFormat } from '../../core/export/streaming-contract';
import PortableVault from './PortableVault.svelte';

let portableMediaOpen = $state(false);
let status = $state('');
let error = $state('');
let busy = $state(false);
let parts = $state<readonly StagedPart[]>([]);
let manifestFilename = $state('');
let stage: LocalExportStage | undefined;
let controller = $state.raw<AbortController>();
let disposed = false;
let selectedManifest = $state.raw<File>();
let selectedParts = $state.raw<File[]>([]);
let restorePreview = $state.raw<RestorePreview>();
let previewExpiry: ReturnType<typeof setTimeout> | undefined;
let activeAction = $state<'export' | 'preview' | 'restore'>();
let previewButton = $state<HTMLButtonElement>();
let singleFilePreview = $state.raw<BackupFileReview>();
let fileInput = $state<HTMLInputElement>();
let confirmFileButton = $state<HTMLButtonElement>();
let letterboxdBusy = $state(false);
let letterboxdParts = $state.raw<LetterboxdPart[]>([]);
let letterboxdNote = $state('');
let trackerBusy = $state(false);
let trackerNote = $state('');
let trackerFile = $state.raw<{ content: string; filename: string; mime: string }>();
async function prepareTracker(kind: 'anime' | 'manga' | 'books') {
  if (trackerBusy || disposed) return;
  trackerBusy = true;
  trackerNote = '';
  trackerFile = undefined;
  try {
    const result =
      kind === 'books'
        ? exportGoodreads(await readJournal())
        : exportMalProgress(await historySnapshot(await applicationLedger()), kind);
    if (disposed) return;
    trackerNote =
      result.total +
      ' rows ready; ' +
      result.skipped +
      ' candidate rows omitted. Nothing uploaded.';
    if (result.total)
      trackerFile = { ...result, mime: kind === 'books' ? 'text/csv' : 'application/xml' };
  } catch {
    if (!disposed) trackerNote = 'Could not prepare the reviewed rows. No file was created.';
  } finally {
    if (!disposed) trackerBusy = false;
  }
}

async function prepareLetterboxd() {
  if (letterboxdBusy || disposed) return;
  letterboxdBusy = true;
  letterboxdNote = '';
  letterboxdParts = [];
  try {
    const rows = await historySnapshot(await applicationLedger());
    if (disposed) return;
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const films = letterboxdHistory(rows, timezone);
    if (!films.length) {
      letterboxdNote = 'No completed films are available to export.';
      return;
    }
    letterboxdParts = letterboxdFiles(films);
    letterboxdNote =
      films.length + ' film entries in ' + letterboxdParts.length + ' files. Nothing uploaded.';
  } catch {
    if (!disposed) letterboxdNote = 'Could not prepare the Letterboxd files. No file was created.';
  } finally {
    if (!disposed) letterboxdBusy = false;
  }
}

function takeRestorePreview() {
  const current = restorePreview;
  restorePreview = undefined;
  if (previewExpiry !== undefined) clearTimeout(previewExpiry);
  previewExpiry = undefined;
  return current;
}

async function discardMultipart(message = '') {
  const previous = takeRestorePreview();
  if (!previous) return;
  status = message;
  await previous.dispose();
}

function resetMultipartSelection() {
  singleFilePreview = undefined;
  status = '';
  error = '';
  void discardMultipart();
}

async function releaseStage() {
  const previous = stage;
  stage = undefined;
  parts = [];
  manifestFilename = '';
  await previous?.abort();
}

async function startExport(format: StreamFormat | 'backup') {
  if (busy || disposed) return;
  singleFilePreview = undefined;
  error = '';
  status = '';
  busy = true;
  const next = new AbortController();
  controller = next;
  activeAction = 'export';
  let current: LocalExportStage | undefined;
  try {
    await releaseStage();
    await discardMultipart();
    const database = await applicationLedgerDatabase();
    next.signal.throwIfAborted();
    const now = new Date();
    const date = now.toISOString().slice(0, 10);
    const archive = format === 'backup';
    const filename = archive ? backupFilenameStem(now) : 'scrobbles-' + date + '.' + format;
    const mime = format === 'csv' ? 'text/csv' : 'application/json';
    current = new LocalExportStage(filename, mime, next.signal, archive);
    stage = current;
    const manifest = archive
      ? await exportBackupParts(database, current, next.signal)
      : await exportHistory(database, format, current, { signal: next.signal });
    next.signal.throwIfAborted();
    if (disposed) {
      await current.abort();
      return;
    }
    parts = current.list();
    manifestFilename = current.manifestFilename();
    status = `Exported ${manifest.occurrenceCount} entries. Skipped malformed records: ${manifest.skippedMalformed}. Schema: ${manifest.schemaVersion}.`;
    if (parts.length === 1) {
      const part = parts[0];
      if (part) {
        const blob = await current.part(part.index);
        next.signal.throwIfAborted();
        download(blob, part.filename);
      }
    }
  } catch (cause) {
    if (current) {
      try {
        await current.abort();
      } catch (cleanupError) {
        error = String(cleanupError);
      }
    }
    if (stage === current) {
      stage = undefined;
      parts = [];
      manifestFilename = '';
    }
    if (!disposed) {
      if (next.signal.aborted) status = 'Export cancelled. No completed export was published.';
      else error = cause instanceof Error ? cause.message : String(cause);
    }
  } finally {
    if (controller === next) {
      controller = undefined;
      activeAction = undefined;
      busy = false;
    }
  }
}

async function downloadPart(part: StagedPart) {
  try {
    const current = stage;
    if (!current) throw new Error('Export no longer available');
    const blob = await current.part(part.index);
    if (stage !== current || disposed) return;
    download(blob, part.filename);
  } catch (cause) {
    error = cause instanceof Error ? cause.message : String(cause);
  }
}

function downloadManifest() {
  if (stage) download(stage.manifestFile(), stage.manifestFilename());
}

function download(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  // Let the browser start reading the object URL before releasing it.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

async function previewMultipart() {
  if (busy || disposed || !selectedManifest || !selectedParts.length) return;
  singleFilePreview = undefined;
  const manifestFile = selectedManifest;
  const files = selectedParts.slice();
  error = '';
  status = '';
  busy = true;
  const next = new AbortController();
  controller = next;
  activeAction = 'preview';
  try {
    await discardMultipart();
    if (manifestFile.size > 8 * 1024 * 1024) throw new Error('Manifest exceeds 8 MiB.');
    const manifest = JSON.parse(await manifestFile.text()) as ArchiveManifest;
    const database = await applicationLedgerDatabase();
    const engine = createHardeningEngine({
      database,
      factory: indexedDB,
      now: Date.now,
      leaseMs: SCRATCH_TTL,
    });
    const reviewed = await engine.previewArchiveRestore(
      manifest,
      files.map((file) => ({ filename: file.name, blob: file })),
      next.signal,
    );
    if (disposed || next.signal.aborted) {
      await reviewed.dispose();
      next.signal.throwIfAborted();
      return;
    }
    restorePreview = reviewed;
    previewExpiry = setTimeout(
      () => void discardMultipart('Preview expired. Verify the same files again to restore.'),
      SCRATCH_TTL,
    );
  } catch (cause) {
    if (next.signal.aborted) status = 'Backup verification cancelled. History did not change.';
    else error = cause instanceof Error ? cause.message : String(cause);
  } finally {
    if (controller === next) {
      controller = undefined;
      activeAction = undefined;
      busy = false;
    }
  }
}

async function applyMultipart() {
  if (busy || disposed || !restorePreview?.summary.newEntries) return;
  const preview = takeRestorePreview()!;
  error = '';
  status = '';
  busy = true;
  const next = new AbortController();
  controller = next;
  activeAction = 'restore';
  try {
    const result = await preview.commit(next.signal);
    status = `Restored ${result.inserted} entries; ${result.existing} already present. No delivery was queued.`;
  } catch (cause) {
    if (next.signal.aborted) status = 'Restore cancelled. History did not change.';
    else error = cause instanceof Error ? cause.message : String(cause);
  } finally {
    if (controller === next) {
      controller = undefined;
      activeAction = undefined;
      busy = false;
    }
    await tick();
    if (!disposed) previewButton?.focus();
  }
}

async function previewBackup(file: File) {
  if (busy || disposed) return;
  singleFilePreview = undefined;
  error = '';
  status = '';
  busy = true;
  try {
    await discardMultipart();
    if (file.size > MAX_IMPORT_BYTES) throw new Error('Backup exceeds the 64 MiB import limit.');
    const text = await file.text();
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error('Malformed backup JSON.');
    }
    if (disposed) return;
    const reviewed = await reviewBackupFile(parsed);
    if (!disposed) singleFilePreview = reviewed;
  } catch (cause) {
    if (!disposed) error = cause instanceof Error ? cause.message : 'Could not review the file.';
  } finally {
    busy = false;
  }
  await tick();
  if (!disposed && singleFilePreview?.newEntries) confirmFileButton?.focus();
}

async function applyFilePreview() {
  const review = singleFilePreview;
  if (busy || disposed || !review?.newEntries) return;
  singleFilePreview = undefined;
  error = '';
  status = '';
  busy = true;
  try {
    const count = await review.commit();
    if (!disposed)
      status = `Restored ${count} ${count === 1 ? 'entry' : 'entries'} locally. No delivery was queued.`;
  } catch (cause) {
    if (!disposed) error = cause instanceof Error ? cause.message : 'Could not restore the file.';
  } finally {
    busy = false;
    await tick();
    if (!disposed) fileInput?.focus();
  }
}

async function discardFilePreview() {
  singleFilePreview = undefined;
  status = 'File preview discarded. History did not change.';
  await tick();
  if (!disposed) fileInput?.focus();
}

import { onMount, onDestroy, tick } from 'svelte';
import { browser } from 'wxt/browser';
import {
  clearLogs,
  exportLogs,
  getLogConfig,
  saveLogConfig,
  type LogConfig,
} from '../../core/logger';

let logConfig = $state<LogConfig>({ enabled: false, level: 'info', logUrls: false });
let logSaving = $state(false);
let logError = $state('');
let logNotice = $state('');
let logRevision = 0;

async function refreshLogging() {
  const revision = ++logRevision;
  const current = await getLogConfig();
  if (!disposed && revision === logRevision) logConfig = current;
}

onDestroy(() => {
  disposed = true;
  controller?.abort();
  singleFilePreview = undefined;
  void releaseStage().catch(() => {});
  void discardMultipart();
});

onMount(() => {
  const change: Parameters<typeof browser.storage.onChanged.addListener>[0] = (changes, area) => {
    if (area === 'local' && Object.hasOwn(changes, 'settings')) void refreshLogging();
  };
  browser.storage.onChanged.addListener(change);
  void refreshLogging();
  return () => browser.storage.onChanged.removeListener(change);
});

async function updateLogging(
  partial: Partial<LogConfig>,
  opener: HTMLInputElement | HTMLSelectElement,
) {
  if (logSaving || disposed) return;
  const restoreFocus = document.activeElement === opener;
  logSaving = true;
  logError = '';
  logNotice = '';
  try {
    await saveLogConfig(partial);
    if (!disposed && (partial.enabled === false || partial.logUrls === false))
      logNotice =
        'Page paths removed from this session. Previously downloaded files are unchanged.';
  } catch {
    if (!disposed)
      logError = 'Could not finish updating the debug log. Check the setting before exporting.';
  } finally {
    await refreshLogging();
    if (!disposed) {
      logSaving = false;
      await tick();
      if (
        restoreFocus &&
        opener.isConnected &&
        !opener.disabled &&
        document.activeElement === document.body
      )
        opener.focus();
    }
  }
}

async function downloadLogs() {
  logError = '';
  logNotice = '';
  busy = true;
  try {
    const json = await exportLogs();
    download(
      new Blob([json], { type: 'application/json' }),
      `omniscrobbler-debug-logs-${new Date().toISOString().slice(0, 10)}.json`,
    );
    logNotice = 'Exported debug logs.';
  } catch {
    logError = 'Could not export debug logs.';
  } finally {
    busy = false;
  }
}

async function clearDebugLogs() {
  logNotice = '';
  logError = '';
  logSaving = true;
  try {
    await clearLogs();
    if (!disposed) logNotice = 'Cleared debug logs from session storage.';
  } catch {
    if (!disposed) logError = 'Could not clear debug logs.';
  } finally {
    if (!disposed) logSaving = false;
  }
}
</script>

<section class="card">
  <div class="backup-heading">
    <h2>Backup</h2>
    <details
      class="portable-media"
      ontoggle={(event) => (portableMediaOpen = event.currentTarget.open)}
    >
      <summary>Portable media exports</summary>
      <details>
        <summary>Letterboxd film export</summary>
        <p class="muted">
          Export local completed film entries only, with watch dates in this device's time zone.
          Ratings, reviews and rewatch flags are not inferred. Check title matches and dates on
          Letterboxd before confirming: it may combine entries for the same film on the same date.
        </p>
        <button class="ghost" disabled={letterboxdBusy} onclick={prepareLetterboxd}>
          Prepare Letterboxd CSV files
        </button>
        {#if letterboxdNote}<p role="status">{letterboxdNote}</p>{/if}
        {#each letterboxdParts as part (part.filename)}
          <button
            class="ghost"
            onclick={() => download(new Blob([part.content], { type: 'text/csv' }), part.filename)}
          >
            Download {part.filename}
          </button>
        {/each}
      </details>

      <details>
        <summary>MyAnimeList and Goodreads local export previews</summary>
        <p class="muted">
          MyAnimeList files use reviewed IDs and only consecutive confirmed units starting at one,
          not estimated or total progress. Goodreads uses books with one known edition ISBN, your
          saved shelf, and a finished date only when logged for that edition. Review files before
          any import.
        </p>
        <button class="ghost" disabled={trackerBusy} onclick={() => prepareTracker('anime')}
          >Prepare anime XML</button
        >
        <button class="ghost" disabled={trackerBusy} onclick={() => prepareTracker('manga')}
          >Prepare manga XML</button
        >
        <button class="ghost" disabled={trackerBusy} onclick={() => prepareTracker('books')}
          >Prepare book CSV</button
        >
        {#if trackerNote}<p role="status">{trackerNote}</p>{/if}
        {#if trackerFile}
          <button
            class="ghost"
            onclick={() => {
              if (trackerFile)
                download(
                  new Blob([trackerFile.content], { type: trackerFile.mime }),
                  trackerFile.filename,
                );
            }}>Download {trackerFile.filename}</button
          >
        {/if}
      </details>
      {#if portableMediaOpen}<PortableVault />{/if}
    </details>
  </div>
  <p class="muted">JSON and CSV history exports contain no credentials or settings.</p>
  <p class="muted">
    Choosing a backup file does not restore History until you confirm. Imports merge by ID and never
    queue delivery. Reconnect accounts separately.
  </p>
  <p class="muted">URLs keep only reviewed media IDs; titles and paths may still be private.</p>
  <p class="muted">Keep your archive. The ledger does not silently evict old history.</p>
  <p class="muted">
    Exports read all history in bounded pages. Large history exports are split into ordered byte
    parts; download the manifest and join the parts in order before opening the JSON, NDJSON or CSV.
    For backup restoration, select the chain manifest and every numbered part. The manifest fixes
    their order; verify the files before merging anything into History.
  </p>

  <div class="actions">
    <button class="primary" disabled={busy} onclick={() => startExport('backup')}>
      Export restorable backup
    </button>
    <button class="ghost" disabled={busy} onclick={() => startExport('json')}>
      Export as JSON
    </button>
    <button class="ghost" disabled={busy} onclick={() => startExport('ndjson')}>
      Export as NDJSON
    </button>
    <button class="ghost" disabled={busy} onclick={() => startExport('csv')}>
      Export history as CSV
    </button>
    {#if busy && controller && activeAction}
      <button class="ghost" onclick={() => controller?.abort()}>
        {activeAction === 'export'
          ? 'Cancel export'
          : activeAction === 'preview'
            ? 'Cancel verification'
            : 'Cancel restore'}
      </button>
    {/if}
    <label class="import">
      <input
        bind:this={fileInput}
        type="file"
        accept="application/json,.json"
        disabled={busy}
        onchange={(event) => {
          const file = event.currentTarget.files?.[0];
          if (file) void previewBackup(file);
          event.currentTarget.value = '';
        }}
      />
      Import a backup file
    </label>
  </div>

  <div class="actions">
    <label>
      Multipart manifest
      <input
        type="file"
        accept="application/json,.json"
        disabled={busy}
        onchange={(event) => {
          selectedManifest = event.currentTarget.files?.[0];
          resetMultipartSelection();
        }}
      />
    </label>
    <label>
      All numbered backup parts
      <input
        type="file"
        multiple
        accept="application/json,.json"
        disabled={busy}
        onchange={(event) => {
          selectedParts = Array.from(event.currentTarget.files ?? []);
          resetMultipartSelection();
        }}
      />
    </label>
    {#if selectedParts.length}<span>{selectedParts.length} parts selected</span>{/if}
    <button
      bind:this={previewButton}
      disabled={busy || !selectedManifest || !selectedParts.length}
      onclick={() => void previewMultipart()}
    >
      Verify backup and preview
    </button>
  </div>

  {#if singleFilePreview}
    <p class="alert" role="status">
      File review: {singleFilePreview.newEntries} new; {singleFilePreview.existing} already present. Skipped
      malformed records: {singleFilePreview.skipped}. Nothing has been restored.
    </p>
    {#if singleFilePreview.newEntries}
      <button class="primary" bind:this={confirmFileButton} onclick={() => void applyFilePreview()}
        >Restore reviewed file</button
      >
    {/if}
    <button class="ghost" onclick={() => void discardFilePreview()}>Discard file preview</button>
  {/if}

  {#if restorePreview}
    <p class="alert" role="status">
      Verified {restorePreview.summary.parts} backup parts. {restorePreview.summary.newEntries} new entries;
      {restorePreview.summary.existing} already present. Nothing has been restored.
    </p>
    {#if restorePreview.summary.newEntries}
      <button class="primary" onclick={() => void applyMultipart()}>Restore verified backup</button>
    {/if}
    <button
      class="ghost"
      onclick={() => void discardMultipart('Preview discarded. History did not change.')}
    >
      Discard restore preview
    </button>
  {/if}

  {#if status}
    <p class="alert" role="status">{status}</p>
  {/if}
  {#if parts.length && !busy}
    <div class="actions">
      <button class="ghost" title={manifestFilename} onclick={downloadManifest}
        >Download manifest</button
      >
      {#each parts as part (part.index)}
        <button class="ghost" onclick={() => downloadPart(part)}>{part.filename}</button>
      {/each}
    </div>
  {/if}
  {#if error}
    <p class="alert danger" role="alert">{error}</p>
  {/if}
</section>

<section class="card">
  <h2>Debug Logging</h2>
  <p class="muted">
    Off by default. When enabled, records recent connector and tracker decisions in a local session
    buffer (never sent to a remote server). Page URLs require their own opt-in. Turning either
    setting off removes page paths from this session.
  </p>

  <div class="log-controls">
    <label class="toggle-label">
      <input
        type="checkbox"
        checked={logConfig.enabled}
        disabled={logSaving}
        onchange={(e) => void updateLogging({ enabled: e.currentTarget.checked }, e.currentTarget)}
      />
      Enable debug logging
    </label>

    <label class="toggle-label">
      <input
        type="checkbox"
        checked={logConfig.logUrls}
        disabled={logSaving || !logConfig.enabled}
        onchange={(e) => void updateLogging({ logUrls: e.currentTarget.checked }, e.currentTarget)}
      />
      Include page URLs in logs
    </label>

    <label class="select-label">
      Log level:
      <select
        value={logConfig.level}
        disabled={logSaving || !logConfig.enabled}
        onchange={(e) =>
          void updateLogging(
            {
              level: e.currentTarget.value as 'debug' | 'info' | 'warn' | 'error',
            },
            e.currentTarget,
          )}
      >
        <option value="debug">Debug (verbose)</option>
        <option value="info">Info (standard)</option>
        <option value="warn">Warn</option>
        <option value="error">Error</option>
      </select>
    </label>
  </div>

  <div class="actions">
    <button class="ghost" disabled={busy || logSaving} onclick={downloadLogs}
      >Export debug logs</button
    >
    <button class="ghost" disabled={busy || logSaving} onclick={clearDebugLogs}>Clear logs</button>
  </div>
  {#if logNotice}<p class="alert" role="status">{logNotice}</p>{/if}
  {#if logError}<p class="alert danger" role="alert">{logError}</p>{/if}
</section>

<style>
.backup-heading {
  position: relative;
}

.portable-media > summary {
  position: absolute;
  inset-block-start: 0;
  inset-inline-end: 0;
  cursor: pointer;
}

.portable-media[open] {
  margin-block-start: 0.5rem;
}

@media (max-width: 300px) {
  .portable-media > summary {
    position: static;
  }
}

.portable-media > details {
  margin: 0.5rem 0 0 1rem;
}

p {
  margin: 0.4rem 0 0;
}

.actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.75rem;
  margin-top: 0.75rem;
}

.log-controls {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  margin-top: 0.75rem;
}

.toggle-label,
.select-label {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  font-size: 0.9rem;
}

select {
  padding: 0.25rem 0.5rem;
  font-size: 0.85rem;
  border-radius: 4px;
  background: var(--surface);
  color: var(--text);
  border: 1px solid var(--border);
}

.import {
  position: relative;
  font-size: 0.85rem;
  color: var(--accent);
  cursor: pointer;
  text-decoration: underline;
}

/*
 * The input stays focusable: `display: none` would take it out of the tab order, leaving the
 * import action reachable by pointer only. It covers the label so a click lands on it, and the
 * label carries the focus ring because the input itself is transparent.
 */
.import input {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  opacity: 0;
  cursor: pointer;
}

.import:has(input:focus-visible) {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
  border-radius: 4px;
}
</style>
