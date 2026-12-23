<script lang="ts">
import { onMount } from 'svelte';
import {
  clearPrimeVideoActivity,
  importPrimeVideoActivity,
  listPrimeVideoActivity,
  MAX_PRIME_VIDEO_BYTES,
  mergePrimeVideoActivity,
  parsePrimeVideoActivity,
  primeVideoActivityKey,
  type PrimeViewingActivity,
} from '../../core/prime-video-import';

let rows = $state<PrimeViewingActivity[]>([]);
let fileText = $state('');
let preview = $state<PrimeViewingActivity[]>([]);
let invalid = $state(0);
let added = $state(0);
let error = $state('');
let note = $state('');
let busy = $state(false);
let confirmClear = $state(false);
let limit = $state(20);
let filter = $state('');
let revision = 0;
const shown = $derived(
  rows.filter((row) => row.title.toLowerCase().includes(filter.trim().toLowerCase())),
);
function display(row: PrimeViewingActivity): string {
  return (
    row.time.slice(0, 16).replace('T', ' ') +
    ' — ' +
    row.title +
    (row.episodeTitle ? ' · ' + row.episodeTitle : '')
  );
}
async function load() {
  rows = await listPrimeVideoActivity();
}
onMount(() => {
  void load().catch(() => (error = 'Unable to read imported Prime Video activity.'));
  return () => {
    revision++;
  };
});
function prepare() {
  error = '';
  note = '';
  preview = [];
  invalid = 0;
  added = 0;
  if (!fileText) return;
  try {
    const result = parsePrimeVideoActivity(fileText);
    invalid = result.invalid;
    added = mergePrimeVideoActivity(rows, result.rows).added;
    preview = result.rows;
  } catch (cause) {
    error = cause instanceof Error ? cause.message : 'Unable to parse CSV.';
  }
}
async function choose(file: File | undefined) {
  const current = ++revision;
  fileText = '';
  prepare();
  if (!file) return;
  if (file.size > MAX_PRIME_VIDEO_BYTES) {
    error = 'CSV exceeds 4 MiB.';
    return;
  }
  try {
    const text = await file.text();
    if (current !== revision) return;
    fileText = text;
    prepare();
  } catch {
    if (current === revision) error = 'Unable to read CSV.';
  }
}
async function commit() {
  busy = true;
  error = '';
  note = '';
  try {
    const count = await importPrimeVideoActivity(preview);
    await load();
    preview = [];
    fileText = '';
    invalid = 0;
    added = 0;
    note = count + ' new activity rows imported locally.';
  } catch {
    error = 'Import failed. Existing activity remains unchanged.';
  } finally {
    busy = false;
  }
}
async function clear() {
  busy = true;
  error = '';
  note = '';
  try {
    await clearPrimeVideoActivity();
    rows = [];
    confirmClear = false;
    revision++;
    fileText = '';
    prepare();
    note = 'Imported Prime Video activity cleared.';
  } catch {
    error = 'Unable to clear imported Prime Video activity.';
  } finally {
    busy = false;
  }
}
</script>

<details class="card">
  <summary>Import Prime Video viewing activity</summary>
  <p class="muted">
    Select a Prime Video watch-history CSV exported by a user-supplied exporter. The file must use
    the nine documented columns. This imports local viewing activity, not verified completions. It
    does not use Prime Video credentials or scrape the page. Nothing is sent to a provider or added
    to the delivery queue.
  </p>
  <label>
    Prime Video watch-history CSV
    <input
      type="file"
      accept=".csv,text/csv"
      disabled={busy}
      onchange={(e) => void choose(e.currentTarget.files?.[0])}
    />
  </label>
  {#if error}<p role="alert">{error}</p>{/if}
  {#if note}<p role="status">{note}</p>{/if}
  {#if preview.length || invalid}
    <p>{preview.length} valid rows · {added} new · {invalid} invalid (skipped)</p>
    {#each preview.slice(0, 5) as row (primeVideoActivityKey(row))}
      <p>{display(row)}</p>
    {/each}
    <button class="primary" disabled={busy || !added} onclick={() => void commit()}
      >Import locally</button
    >
  {/if}
  {#if rows.length}
    <p>{rows.length} imported Prime Video activity rows</p>
    <input
      type="search"
      aria-label="Filter imported Prime Video activity"
      bind:value={filter}
      oninput={() => (limit = 20)}
    />
    <ul>
      {#each shown.slice(0, limit) as row (primeVideoActivityKey(row))}
        <li>{display(row)}</li>
      {/each}
    </ul>
    {#if shown.length > limit}<button class="ghost" onclick={() => (limit += 20)}>Show more</button
      >{/if}
    {#if confirmClear}
      <button class="ghost" disabled={busy} onclick={() => void clear()}
        >Clear imported Prime Video activity</button
      >
      <button class="ghost" onclick={() => (confirmClear = false)}>Cancel</button>
    {:else}
      <button class="ghost" onclick={() => (confirmClear = true)}
        >Clear imported Prime Video activity…</button
      >
    {/if}
  {/if}
</details>

<style>
label {
  display: block;
  margin: 0.5rem 0;
}
li {
  overflow-wrap: anywhere;
}
</style>
