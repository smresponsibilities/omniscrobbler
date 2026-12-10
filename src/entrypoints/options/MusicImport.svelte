<script lang="ts">
import { onMount } from 'svelte';
import {
  clearListens,
  importListens,
  listenKey,
  MAX_LISTEN_BYTES,
  mergeListens,
  parseListenbrainz,
  readListens,
  type ImportedListen,
} from '../../core/listenbrainz-import';
let rows = $state<ImportedListen[]>([]);
let preview = $state<ImportedListen[]>([]);
let skipped = $state(0);
let duplicates = $state(0);
let added = $state(0);
let busy = $state(true);
let error = $state('');
let notice = $state('');
let query = $state('');
let limit = $state(20);
let revision = 0;
const filtered = $derived(
  rows.filter((row) =>
    (row.track + ' ' + row.artist + ' ' + row.release)
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  ),
);
onMount(() => {
  void readListens()
    .then((value) => (rows = value))
    .catch(() => (error = 'Unable to read music import.'))
    .finally(() => (busy = false));
  return () => {
    revision++;
  };
});
async function choose(file?: File) {
  const current = ++revision;
  preview = [];
  skipped = 0;
  duplicates = 0;
  added = 0;
  notice = '';
  error = '';
  if (!file) return;
  if (file.size > MAX_LISTEN_BYTES) {
    error = 'File exceeds 4 MiB.';
    return;
  }
  try {
    const result = parseListenbrainz(await file.text());
    if (current !== revision) return;
    added = mergeListens(rows, result.rows).added;
    preview = result.rows;
    skipped = result.skipped;
    duplicates = result.duplicates + result.rows.length - added;
    if (!preview.length) notice = 'No valid listening activity found.';
  } catch {
    if (current === revision) error = 'Unable to preview this file or local limit reached.';
  }
}
async function commit() {
  busy = true;
  revision++;
  try {
    const count = await importListens(preview);
    rows = await readListens();
    preview = [];
    added = 0;
    skipped = 0;
    duplicates = 0;
    notice = count + ' new listens imported locally.';
  } catch {
    error = 'Import failed. Existing history is unchanged.';
  } finally {
    busy = false;
  }
}
async function clear() {
  if (
    !window.confirm(
      'Delete imported music history? Manual journal and verified scrobbles stay unchanged.',
    )
  )
    return;
  busy = true;
  revision++;
  try {
    await clearListens();
    rows = [];
    preview = [];
    added = 0;
    skipped = 0;
    duplicates = 0;
    notice = 'Imported music history cleared.';
  } catch {
    error = 'Unable to clear imported listens.';
  } finally {
    busy = false;
  }
}
</script>

<section class="card stack">
  <h2>Imported music history</h2>
  <p class="muted">
    From your ListenBrainz history archive, extract a monthly listens JSONL file. Imported listens
    remain provider-reported activity, not verified playback in OmniScrobbler. No API key or network
    request is needed.
  </p>
  <label class="field"
    >ListenBrainz monthly JSONL <input
      type="file"
      accept=".jsonl,.ndjson,application/json"
      disabled={busy}
      onchange={(e) => void choose(e.currentTarget.files?.[0])}
    /></label
  >
  {#if error}<p role="alert">{error}</p>{/if}
  {#if notice}<p role="status">{notice}</p>{/if}
  {#if preview.length || skipped}
    <p>{preview.length} valid unique · {added} new · {duplicates} repeated · {skipped} skipped</p>
    {#each preview.slice(0, 5) as row (listenKey(row))}<p>{row.artist} — {row.track}</p>{/each}
    <button class="primary" disabled={busy || !added} onclick={commit}
      >Import listens locally</button
    >
  {/if}
  {#if rows.length}
    <p>{rows.length} imported listens</p>
    <input
      type="search"
      aria-label="Filter imported music"
      bind:value={query}
      oninput={() => (limit = 20)}
    />
    {#each filtered.slice(0, limit) as row (listenKey(row))}
      <p>
        {row.artist} — {row.track}{row.release ? ' · ' + row.release : ''} · {new Date(
          row.listenedAt * 1000,
        ).toLocaleString()}
      </p>
    {/each}
    {#if filtered.length > limit}<button class="ghost" onclick={() => (limit += 20)}
        >Show more</button
      >{/if}
    <button class="danger" disabled={busy} onclick={clear}>Clear imported music…</button>
  {/if}
</section>

<style>
p {
  overflow-wrap: anywhere;
}
</style>
