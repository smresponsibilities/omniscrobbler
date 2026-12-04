<script lang="ts">
import {
  exportStore,
  importStore,
  MAX_IMPORT_BYTES,
  toCsv,
  type BackupFile,
} from '../../core/backup';
import { get } from '../../core/storage';

let status = $state('');
let error = $state('');
let busy = $state(false);

async function downloadBackup() {
  error = '';
  busy = true;
  try {
    const backup = await exportStore();
    download(
      new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' }),
      `omniscrobbler-backup-${new Date().toISOString().slice(0, 10)}.json`,
    );
    // The backup holds the raw storage keys, so the count has to come out of the store. The
    // previous `backup.history` never existed and the message always claimed zero entries.
    const entries = backup.store.history;
    status = `Exported ${Array.isArray(entries) ? entries.length : 0} entries. Skipped malformed records: ${backup.skippedRecords ?? 0}.`;
  } catch (cause) {
    error = cause instanceof Error ? cause.message : String(cause);
  } finally {
    busy = false;
  }
}

/** Spreadsheet-shaped export of the local log, alongside the full JSON envelope. */
async function downloadCsv() {
  error = '';
  busy = true;
  try {
    const events = (await get('history')) ?? [];
    download(new Blob([toCsv(events)], { type: 'text/csv' }), 'scrobbles.csv');
    status = `Exported ${events.length} entries as CSV.`;
  } catch (cause) {
    error = cause instanceof Error ? cause.message : String(cause);
  } finally {
    busy = false;
  }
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

async function uploadBackup(file: File) {
  error = '';
  status = '';
  busy = true;
  try {
    if (file.size > MAX_IMPORT_BYTES) throw new Error('Backup exceeds the 64 MiB import limit.');
    const backup = JSON.parse(await file.text()) as BackupFile;
    const result = await importStore(backup);
    status = `Added ${result.added} entries. Skipped malformed records: ${result.skipped}. No delivery was queued.`;
  } catch (cause) {
    error = cause instanceof Error ? cause.message : String(cause);
  } finally {
    busy = false;
  }
}

import { onMount } from 'svelte';
import {
  clearLogs,
  exportLogs,
  getLogConfig,
  saveLogConfig,
  type LogConfig,
} from '../../core/logger';

let logConfig = $state<LogConfig>({ enabled: false, level: 'info', logUrls: false });

onMount(() => {
  void getLogConfig().then((cfg) => {
    logConfig = cfg;
  });
});

async function updateLogging(partial: Partial<LogConfig>) {
  await saveLogConfig(partial);
  logConfig = await getLogConfig();
}

async function downloadLogs() {
  error = '';
  busy = true;
  try {
    const json = await exportLogs();
    download(
      new Blob([json], { type: 'application/json' }),
      `omniscrobbler-debug-logs-${new Date().toISOString().slice(0, 10)}.json`,
    );
    status = 'Exported debug logs.';
  } catch (cause) {
    error = cause instanceof Error ? cause.message : String(cause);
  } finally {
    busy = false;
  }
}

async function clearDebugLogs() {
  await clearLogs();
  status = 'Cleared debug logs from session storage.';
}
</script>

<section class="card">
  <h2>Backup</h2>
  <p class="muted">JSON exports include history, not credentials or settings.</p>
  <p class="muted">Imports merge by id and never queue delivery. Reconnect accounts separately.</p>
  <p class="muted">URLs keep only reviewed media IDs; titles and paths may still be private.</p>
  <p class="muted">Keep your archive. The ledger does not silently evict old history.</p>
  <p class="muted">
    JSON and CSV exports currently support up to 25,000 records. Larger complete exports are
    blocked rather than silently truncated; all records remain in History. Streaming archives
    will be supported in a later release.
  </p>

  <div class="actions">
    <button class="primary" disabled={busy} onclick={downloadBackup}>Export as JSON</button>
    <button class="ghost" disabled={busy} onclick={downloadCsv}>Export history as CSV</button>
    <label class="import">
      <input
        type="file"
        accept="application/json,.json"
        disabled={busy}
        onchange={(event) => {
          const file = event.currentTarget.files?.[0];
          if (file) void uploadBackup(file);
          event.currentTarget.value = '';
        }}
      />
      Import a backup file
    </label>
  </div>

  {#if status}
    <p class="alert" role="status">{status}</p>
  {/if}
  {#if error}
    <p class="alert danger" role="alert">{error}</p>
  {/if}
</section>

<section class="card">
  <h2>Debug Logging</h2>
  <p class="muted">
    Off by default. When enabled, records recent connector and tracker decisions in a local session
    buffer (never sent to a remote server). Page URLs are never included unless explicitly enabled.
  </p>

  <div class="log-controls">
    <label class="toggle-label">
      <input
        type="checkbox"
        checked={logConfig.enabled}
        onchange={(e) => void updateLogging({ enabled: e.currentTarget.checked })}
      />
      Enable debug logging
    </label>

    <label class="toggle-label">
      <input
        type="checkbox"
        checked={logConfig.logUrls}
        disabled={!logConfig.enabled}
        onchange={(e) => void updateLogging({ logUrls: e.currentTarget.checked })}
      />
      Include page URLs in logs
    </label>

    <label class="select-label">
      Log level:
      <select
        value={logConfig.level}
        disabled={!logConfig.enabled}
        onchange={(e) =>
          void updateLogging({
            level: e.currentTarget.value as 'debug' | 'info' | 'warn' | 'error',
          })}
      >
        <option value="debug">Debug (verbose)</option>
        <option value="info">Info (standard)</option>
        <option value="warn">Warn</option>
        <option value="error">Error</option>
      </select>
    </label>
  </div>

  <div class="actions">
    <button class="ghost" disabled={busy} onclick={downloadLogs}>Export debug logs</button>
    <button class="ghost" disabled={busy} onclick={clearDebugLogs}>Clear logs</button>
  </div>
</section>

<style>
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
