<script lang="ts">
import { onMount } from 'svelte';
import {
  activityKey,
  clearNetflixActivity,
  importNetflixActivity,
  reviewNetflixActivity,
  MAX_NETFLIX_BYTES,
  mergeNetflixActivity,
  parseNetflixActivity,
  type DateOrder,
  type ViewingActivity,
} from '../../core/netflix-import';
import type { ViewingImportReview } from '../../core/viewing-import-review';

let view = $state.raw<ViewingImportReview<ViewingActivity>>();
let fileReview = $state.raw<ViewingImportReview<ViewingActivity>>();
const rows = $derived(view?.rows ?? []);
let fileText = $state('');
let order = $state<DateOrder>('mdy');
let preview = $state.raw<ViewingActivity[]>([]);
let invalid = $state(0);
let added = $state(0);
let error = $state('');
let note = $state('');
let busy = $state(false);
let loading = $state(true);
let clearReview = $state.raw<ViewingImportReview<ViewingActivity>>();
let limit = $state(20);
let filter = $state('');
let revision = 0;
const shown = $derived(
  rows.filter((row) => row.title.toLowerCase().includes(filter.trim().toLowerCase())),
);

async function load() {
  view = await reviewNetflixActivity();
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
    const result = parseNetflixActivity(fileText, order);
    invalid = result.invalid;
    added = mergeNetflixActivity(rows, result.rows).added;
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
  if (file.size > MAX_NETFLIX_BYTES) {
    error = 'CSV exceeds 2 MiB.';
    return;
  }
  try {
    const text = await file.text();
    const reviewed = await reviewNetflixActivity();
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
    const count = await importNetflixActivity(incoming, review);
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
    await clearNetflixActivity(review);
    await load();
    note = 'Imported viewing activity cleared.';
  } catch (cause) {
    error = cause instanceof Error ? cause.message : 'Unable to clear imported activity.';
    await load().catch(() => {});
  } finally {
    busy = false;
  }
}
</script>

<details class="card">
  <summary>Import Netflix viewing activity</summary>
  <p class="muted">
    Download the Title,Date CSV from your Netflix profile's Viewing activity page. This is local
    viewing activity, not verified completed watches. It is separate from scrobbles, provider
    delivery, statistics and scrobble backups.
  </p>
  <label>
    Date format for dates with slashes or dots
    <select bind:value={order} onchange={prepare} disabled={busy}>
      <option value="mdy">Month / day / year</option>
      <option value="dmy">Day / month / year</option>
    </select>
  </label>
  <label>
    Netflix CSV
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
    {#each preview.slice(0, 5) as row (activityKey(row))}
      <p>{row.date} — {row.title}</p>
    {/each}
    <button class="primary" disabled={busy || !fileReview || !added} onclick={() => void commit()}
      >Import locally</button
    >
  {/if}
  {#if rows.length}
    <p>{rows.length} imported activity rows</p>
    <input
      type="search"
      aria-label="Filter imported viewing activity"
      bind:value={filter}
      oninput={() => (limit = 20)}
    />
    <ul>
      {#each shown.slice(0, limit) as row (activityKey(row))}
        <li>{row.date} — {row.title}</li>
      {/each}
    </ul>
    {#if shown.length > limit}<button class="ghost" onclick={() => (limit += 20)}>Show more</button
      >{/if}
    {#if clearReview}
      <button class="ghost" disabled={busy} onclick={() => void clear()}
        >Clear imported activity</button
      >
      <button class="ghost" onclick={() => (clearReview = undefined)}>Cancel</button>
    {:else}
      <button class="ghost" disabled={busy} onclick={() => (clearReview = view)}
        >Clear imported activity…</button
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
