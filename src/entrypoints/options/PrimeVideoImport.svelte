<script lang="ts">
import { onMount } from 'svelte';
import {
  clearPrimeVideoActivity,
  importPrimeVideoActivity,
  reviewPrimeVideoActivity,
  MAX_PRIME_VIDEO_BYTES,
  mergePrimeVideoActivity,
  parsePrimeVideoActivity,
  primeVideoActivityKey,
  type PrimeViewingActivity,
} from '../../core/prime-video-import';
import type { ViewingImportReview } from '../../core/viewing-import-review';

let view = $state.raw<ViewingImportReview<PrimeViewingActivity>>();
let fileReview = $state.raw<ViewingImportReview<PrimeViewingActivity>>();
const rows = $derived(view?.rows ?? []);
let fileText = $state('');
let preview = $state.raw<PrimeViewingActivity[]>([]);
let invalid = $state(0);
let added = $state(0);
let error = $state('');
let note = $state('');
let busy = $state(false);
let loading = $state(true);
let clearReview = $state.raw<ViewingImportReview<PrimeViewingActivity>>();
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
  view = await reviewPrimeVideoActivity();
}
onMount(() => {
  void load()
    .catch(
      (cause) =>
        (error = cause instanceof Error ? cause.message : 'Unable to read imported activity.'),
    )
    .finally(() => (loading = false));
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
  fileReview = undefined;
  clearReview = undefined;
  fileText = '';
  prepare();
  if (!file) return;
  if (file.size > MAX_PRIME_VIDEO_BYTES) {
    error = 'CSV exceeds 4 MiB.';
    return;
  }
  try {
    const text = await file.text();
    const reviewed = await reviewPrimeVideoActivity();
    if (current !== revision) return;
    view = reviewed;
    fileReview = reviewed;
    fileText = text;
    prepare();
  } catch {
    if (current === revision) error = 'Unable to read CSV.';
  }
}
function resetFile() {
  revision++;
  fileText = '';
  preview = [];
  invalid = 0;
  added = 0;
  fileReview = undefined;
}

async function commit() {
  const review = fileReview;
  if (busy || !review || !added) return;
  busy = true;
  clearReview = undefined;
  error = '';
  note = '';
  const incoming = preview;
  resetFile();
  try {
    const count = await importPrimeVideoActivity(incoming, review);
    await load();
    note = count + ' new activity rows imported locally.';
  } catch (cause) {
    error = cause instanceof Error ? cause.message : 'Import failed. Review the source again.';
    await load().catch(() => {});
  } finally {
    busy = false;
  }
}

async function clear() {
  const review = clearReview;
  if (busy || !review || !review.rows.length) return;
  clearReview = undefined;
  busy = true;
  error = '';
  note = '';
  resetFile();
  try {
    await clearPrimeVideoActivity(review);
    await load();
    note = 'Imported Prime Video activity cleared.';
  } catch (cause) {
    error = cause instanceof Error ? cause.message : 'Unable to clear imported activity.';
    await load().catch(() => {});
  } finally {
    busy = false;
  }
}
</script>

<details class="card">
  <summary>Import Prime Video</summary>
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
      disabled={busy || loading}
      onchange={(e) => {
        const file = e.currentTarget.files?.[0];
        e.currentTarget.value = '';
        void choose(file);
      }}
    />
  </label>
  {#if error}<p role="alert">{error}</p>{/if}
  {#if note}<p role="status">{note}</p>{/if}
  {#if preview.length || invalid}
    <p>{preview.length} valid rows · {added} new · {invalid} invalid (skipped)</p>
    {#each preview.slice(0, 5) as row (primeVideoActivityKey(row))}
      <p>{display(row)}</p>
    {/each}
    <button class="primary" disabled={busy || !fileReview || !added} onclick={() => void commit()}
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
    {#if clearReview}
      <button class="ghost" disabled={busy} onclick={() => void clear()}
        >Clear imported Prime Video activity</button
      >
      <button class="ghost" onclick={() => (clearReview = undefined)}>Cancel</button>
    {:else}
      <button class="ghost" disabled={busy} onclick={() => (clearReview = view)}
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
