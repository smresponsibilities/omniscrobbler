<script lang="ts">
import { onMount } from 'svelte';
import {
  clearYouTubeActivity,
  importYouTubeActivity,
  reviewYouTubeActivity,
  MAX_YOUTUBE_BYTES,
  mergeYouTubeActivity,
  parseYouTubeActivity,
  youtubeActivityKey,
  type YouTubeActivity,
} from '../../core/youtube-import';
import type { ViewingImportReview } from '../../core/viewing-import-review';

let view = $state.raw<ViewingImportReview<YouTubeActivity>>();
let fileReview = $state.raw<ViewingImportReview<YouTubeActivity>>();
const rows = $derived(view?.rows ?? []);
let preview = $state.raw<YouTubeActivity[]>([]);
let invalid = $state(0);
let added = $state(0);
let error = $state('');
let note = $state('');
let busy = $state(false);
let loading = $state(true);
let limit = $state(20);
let filter = $state('');
let revision = 0;
const shown = $derived(
  rows.filter((row) => row.title.toLowerCase().includes(filter.trim().toLowerCase())),
);

async function load() {
  view = await reviewYouTubeActivity();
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

async function choose(file: File | undefined) {
  const current = ++revision;
  fileReview = undefined;
  preview = [];
  invalid = 0;
  added = 0;
  error = '';
  note = '';
  if (!file) return;
  if (file.size > MAX_YOUTUBE_BYTES) {
    error = 'JSON exceeds 4 MiB.';
    return;
  }
  try {
    const result = parseYouTubeActivity(await file.text());
    const reviewed = await reviewYouTubeActivity();
    if (current !== revision) return;
    view = reviewed;
    fileReview = reviewed;
    invalid = result.invalid;
    added = mergeYouTubeActivity(reviewed.rows, result.rows).added;
    preview = result.rows;
    if (!preview.length && !invalid) note = 'This file contains no viewing activity.';
  } catch {
    if (current === revision) error = 'Unable to import this watch-history JSON file.';
  }
}

function resetFile() {
  revision++;
  preview = [];
  invalid = 0;
  added = 0;
  fileReview = undefined;
}

async function commit() {
  const review = fileReview;
  if (busy || !review || !added) return;
  busy = true;
  error = '';
  note = '';
  const incoming = preview;
  resetFile();
  try {
    const count = await importYouTubeActivity(incoming, review);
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
  const review = view;
  if (busy || !review || !review.rows.length) return;
  if (!window.confirm('Clear all imported YouTube activity? Live history stays unchanged.')) return;
  busy = true;
  error = '';
  note = '';
  resetFile();
  try {
    await clearYouTubeActivity(review);
    await load();
    note = 'Imported YouTube activity cleared.';
  } catch (cause) {
    error = cause instanceof Error ? cause.message : 'Unable to clear imported activity.';
    await load().catch(() => {});
  } finally {
    busy = false;
  }
}
</script>

<details class="card">
  <summary>Import YouTube viewing activity</summary>
  <p class="muted">
    Export YouTube history in JSON format from Google Takeout and select watch-history.json. This
    imports viewing activity, not verified completions. Nothing is sent to a provider.
  </p>
  <label>
    YouTube watch-history JSON
    <input
      type="file"
      accept=".json,application/json"
      disabled={busy || loading}
      onchange={(e) => {
        const file = e.currentTarget.files?.[0];
        e.currentTarget.value = '';
        void choose(file);
      }}
    />
  </label>
  {#if loading}<p role="status">Loading imported activity…</p>{/if}
  {#if error}<p role="alert">{error}</p>{/if}
  {#if note}<p role="status">{note}</p>{/if}
  {#if preview.length || invalid}
    <p>{preview.length} unique valid rows · {added} new · {invalid} skipped</p>
    {#each preview.slice(0, 5) as row (youtubeActivityKey(row))}
      <p>{row.time.slice(0, 10)} — {row.title}</p>
    {/each}
    <button class="primary" disabled={busy || !fileReview || !added} onclick={commit}
      >Import locally</button
    >
  {/if}
  {#if rows.length}
    <p>{rows.length} imported YouTube activity rows</p>
    <input
      type="search"
      aria-label="Filter imported YouTube activity"
      bind:value={filter}
      oninput={() => (limit = 20)}
    />
    <ul>
      {#each shown.slice(0, limit) as row (youtubeActivityKey(row))}
        <li>{row.time.slice(0, 10)} — {row.title}</li>
      {/each}
    </ul>
    {#if shown.length > limit}
      <button class="ghost" onclick={() => (limit += 20)}>Show more</button>
    {/if}
    <button class="ghost" disabled={busy} onclick={clear}>Clear YouTube activity…</button>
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
