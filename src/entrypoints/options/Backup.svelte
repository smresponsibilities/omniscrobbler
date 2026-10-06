<script lang="ts">
import { exportStore, importStore, toCsv, type BackupFile } from '../../core/backup';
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
      `content-scrobbler-backup-${new Date().toISOString().slice(0, 10)}.json`,
    );
    // The backup holds the raw storage keys, so the count has to come out of the store. The
    // previous `backup.history` never existed and the message always claimed zero entries.
    const entries = backup.store.history;
    status = `Exported ${Array.isArray(entries) ? entries.length : 0} entries.`;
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
  URL.revokeObjectURL(url);
}

async function uploadBackup(file: File) {
  error = '';
  status = '';
  busy = true;
  try {
    const backup = JSON.parse(await file.text()) as BackupFile;
    await importStore(backup);
    status = `Imported ${file.name}. Entries were merged by id.`;
  } catch (cause) {
    error = cause instanceof Error ? cause.message : String(cause);
  } finally {
    busy = false;
  }
}
</script>

<section class="card">
  <h2>Backup</h2>
  <p class="muted">
    Your history lives in this browser only. Export it to move machines, or import a file to merge
    it back — entries are matched by id, so importing twice changes nothing the second time and a
    newer local entry is never overwritten. The CSV export is history only, shaped for a
    spreadsheet; the JSON file is the complete, re-importable store.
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
