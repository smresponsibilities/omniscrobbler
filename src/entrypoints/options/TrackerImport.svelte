<script lang="ts">
import { changeJournal, readJournal } from '../../core/journal';
import {
  TRACKER_IMPORT_LIMIT,
  applyTrackerImport,
  parseMalExport,
  previewTrackerImport,
  rollbackTrackerImport,
  type TrackerEntry,
} from '../../core/tracker-import';
let { onrestored }: { onrestored: () => Promise<void> } = $props();
let rows = $state<TrackerEntry[]>([]);
let preview = $state<{ add: TrackerEntry[]; skipped: number } | null>(null);
let added = $state<string[]>([]);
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
    if (file.size > TRACKER_IMPORT_LIMIT) throw new Error('Tracker export exceeds 2 MiB.');
    const entries = parseMalExport(await file.text());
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
  if (!preview || busy || !window.confirm('Import these MyAnimeList entries as local works?'))
    return;
  busy = true;
  const ids: string[] = [];
  try {
    await changeJournal((value) => {
      const result = applyTrackerImport(value, rows);
      ids.push(...result.added);
      return result.data;
    });
    added = ids;
    preview = null;
    rows = [];
    await onrestored();
    note = `${ids.length} work(s) imported locally. No provider delivery.`;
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
    Dry run shows new works before writing. Existing works with the same title and category are
    skipped. Import creates local works only, with no sessions and no provider delivery. Roll back
    removes only the works added by the last import.
  </p>
  <label class="field"
    >MyAnimeList export XML <input
      type="file"
      accept=".xml,application/xml"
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
    <button class="primary" disabled={busy} onclick={apply}>Import previewed works</button>
  {/if}
  {#if added.length}
    <button class="ghost" disabled={busy} onclick={() => void rollback()}>Roll back import</button>
  {/if}
  {#if note}<p role="status">{note}</p>{/if}
</details>
