<script lang="ts">
import { onMount } from 'svelte';
import {
  IMPORT_SOURCES,
  commitRetention,
  importUsage,
  previewRetention,
  type ImportSource,
  type RetentionPreview,
} from '../../core/import-retention';

let usage = $state<Awaited<ReturnType<typeof importUsage>>>([]);
let key = $state<ImportSource>('imports:netflix');
let day = $state('');
let preview = $state.raw<RetentionPreview | null>(null);
let busy = $state(true);
let notice = $state('');

async function refresh() {
  usage = await importUsage();
}
onMount(() => {
  void refresh().finally(() => (busy = false));
});
async function inspect() {
  busy = true;
  preview = null;
  notice = '';
  try {
    preview = await previewRetention(key, day);
  } catch (error) {
    notice = error instanceof Error ? error.message : 'Unable to preview.';
  } finally {
    busy = false;
  }
}
async function remove() {
  const plan = preview;
  if (!plan || plan.key !== key || plan.day !== day || !plan.removed) return;
  if (!window.confirm('Delete these ' + plan.removed + ' imported activity rows permanently?'))
    return;
  busy = true;
  try {
    const removed = await commitRetention(plan);
    notice = removed + ' imported rows deleted.';
  } catch (error) {
    notice = error instanceof Error ? error.message : 'Unable to delete imported activity.';
  } finally {
    preview = null;
    await refresh();
    busy = false;
  }
}
</script>

<details class="card">
  <summary>Imported history storage and retention</summary>
  <p class="muted">
    Approximate JSON storage size, not total browser quota. Only dated imported activity is eligible
    for deletion. Verified scrobbles, pending jobs, music receipts, course progress, manual journal
    and cumulative game snapshots are untouched. No automatic deletion.
  </p>
  {#each usage as item (item.key)}
    <p>
      {item.label}: {item.error
        ? 'Unavailable — data preserved'
        : item.count + ' rows · ' + (item.bytes / 1024).toFixed(1) + ' KiB'}
    </p>
  {/each}
  <button disabled={busy} onclick={refresh}>Refresh storage usage</button>
  <label class="field">
    Imported activity source
    <select bind:value={key} disabled={busy} onchange={() => (preview = null)}>
      {#each IMPORT_SOURCES as item (item.key)}
        <option value={item.key}>{item.label}</option>
      {/each}
    </select>
  </label>
  <label class="field">
    Delete rows before this UTC date
    <input type="date" bind:value={day} disabled={busy} onchange={() => (preview = null)} />
  </label>
  <p class="muted">
    Keep the cutoff day itself. Preserve any row with an invalid date. Deletion requires browser
    support for cross-context storage locking.
  </p>
  <button disabled={busy || !day} onclick={inspect}>Preview deletion</button>
  {#if preview && preview.key === key && preview.day === day}
    <p role="status">
      {preview.removed} rows eligible for deletion; {preview.unknownDates} undated or invalid rows
      preserved.
    </p>
    <button class="danger" disabled={busy || !preview.removed} onclick={remove}>
      Delete previewed rows
    </button>
  {/if}
  {#if notice}<p role="status">{notice}</p>{/if}
</details>
