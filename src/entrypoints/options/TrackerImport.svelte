<script lang="ts">
import { changeJournal, readJournal, type Work } from '../../core/journal';
import {
  applyTrackerImport,
  readMalExport,
  previewTrackerImport,
  rollbackTrackerImport,
  type TrackerEntry,
  type TrackerPreview,
} from '../../core/tracker-import';
let { onrestored }: { onrestored: () => Promise<void> } = $props();
let rows = $state.raw<TrackerEntry[]>([]);
let preview = $state.raw<TrackerPreview | null>(null);
let added = $state.raw<Work[]>([]);
let busy = $state(false);
let note = $state('');
let revision = 0;
async function choose(file?: File) {
  const current = ++revision;
  rows = [];
  preview = null;
  note = '';
  if (!file) return;
  busy = true;
  try {
    const entries = await readMalExport(file);
    const currentData = previewTrackerImport(await readJournal(), entries);
    if (current !== revision) return;
    rows = entries;
    preview = currentData;
  } catch (error) {
    if (current === revision) note = error instanceof Error ? error.message : 'Unable to preview.';
  } finally {
    if (current === revision) busy = false;
  }
}
async function apply() {
  const reviewed = preview;
  if (
    !reviewed?.add.length ||
    busy ||
    !window.confirm('Import these MyAnimeList entries as local works?')
  )
    return;
  busy = true;
  let imported: Work[] = [];
  try {
    await changeJournal((value) => {
      const result = applyTrackerImport(value, rows, reviewed);
      imported = result.added;
      return result.data;
    });
    added = imported;
    preview = null;
    rows = [];
    await onrestored();
    note = `${imported.length} work(s) imported locally. No provider delivery.`;
  } catch (error) {
    note = error instanceof Error ? error.message : 'Import failed.';
    preview = null;
    rows = [];
  } finally {
    busy = false;
  }
}
async function rollback() {
  if (!added.length || busy || !window.confirm('Remove the works added by this import?')) return;
  busy = true;
  try {
    await changeJournal((value) => rollbackTrackerImport(value, added));
    added = [];
    await onrestored();
    note = 'Import rolled back.';
  } catch (error) {
    note = error instanceof Error ? error.message : 'Rollback failed.';
  } finally {
    busy = false;
  }
}
</script>

<details class="card">
  <summary>Import MyAnimeList XML export</summary>
  <p class="muted">
    Choose the anime or manga export as .xml.gz or .xml. Review shows new works before writing.
    Existing works with the same title and category are skipped. Nothing is sent to MyAnimeList.
    Rollback removes the last import only if its works have not been changed or used.
  </p>
  <label class="field"
    >MyAnimeList export XML <input
      type="file"
      accept=".xml,.xml.gz,.gz,application/xml,application/gzip"
      disabled={busy}
      onchange={(event) => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        void choose(file);
      }}
    /></label
  >
  {#if preview}
    <p>
      {preview.add.length} new work(s) · {preview.skipped} skipped
    </p>
    {#if preview.add.length}
      <details>
        <summary>Review new titles and progress</summary>
        <ul>
          {#each preview.add as entry}
            <li>{entry.title} ({entry.kind}) · {entry.progress}/{entry.total || '?'}</li>
          {/each}
        </ul>
      </details>
      <button class="primary" disabled={busy} onclick={apply}>Import previewed works</button>
    {/if}
  {/if}
  {#if added.length}
    <button class="ghost" disabled={busy} onclick={() => void rollback()}>Roll back import</button>
  {/if}
  {#if note}<p role="status">{note}</p>{/if}
</details>
