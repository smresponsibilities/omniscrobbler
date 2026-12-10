<script lang="ts">
import { onMount } from 'svelte';
import {
  NATIVE_MEDIA_LIMIT,
  parseNativeMedia,
  mergeNativeMedia,
  listNativeMedia,
  importNativeMedia,
  clearNativeMedia,
  type NativeObservation,
} from '../../core/native-media-import';
let rows = $state<NativeObservation[]>([]);
let preview = $state<NativeObservation[]>([]);
let added = $state(0);
let busy = $state(true);
let note = $state('');
let limit = $state(20);
let revision = 0;
onMount(() => {
  void listNativeMedia()
    .then((value) => (rows = value))
    .catch(() => (note = 'Unable to load native observations.'))
    .finally(() => (busy = false));
  return () => {
    revision++;
  };
});
async function choose(file?: File) {
  const current = ++revision;
  preview = [];
  added = 0;
  note = '';
  if (!file) return;
  try {
    if (file.size > NATIVE_MEDIA_LIMIT) throw new Error('File exceeds 2 MiB.');
    const data = parseNativeMedia(await file.text());
    if (current !== revision) return;
    added = mergeNativeMedia(rows, data).added;
    preview = data;
  } catch {
    if (current === revision) note = 'Invalid file, identity conflict or storage limit.';
  }
}
async function commit() {
  busy = true;
  revision++;
  try {
    const count = await importNativeMedia(preview);
    rows = await listNativeMedia();
    preview = [];
    added = 0;
    note = count + ' observations imported.';
  } catch {
    note = 'Import failed; existing data preserved.';
  } finally {
    busy = false;
  }
}
async function clear() {
  if (!window.confirm('Clear imported native observations? The original file remains unchanged.'))
    return;
  busy = true;
  revision++;
  try {
    await clearNativeMedia();
    rows = [];
    preview = [];
    added = 0;
    note = 'Local native observations cleared.';
  } catch {
    note = 'Unable to clear observations.';
  } finally {
    busy = false;
  }
}
</script>

<details class="card">
  <summary>Native media observations · platform pilot</summary>
  <p class="muted">
    Import an explicitly recorded GSMTC, MPRIS or macOS Music JSONL file. Snapshots are separate
    from completed listens and never delivered to a provider. No native messaging or automatic
    filesystem access. Browser-player snapshots are excluded.
  </p>
  <label class="field"
    >Native media JSONL file <input
      type="file"
      accept=".jsonl,.ndjson"
      disabled={busy}
      onchange={(event) => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        void choose(file);
      }}
    /></label
  >
  {#if preview.length}<p>{added} new of {preview.length} observations</p>
    <button disabled={busy || !added} onclick={commit}>Import native observations</button>{/if}
  {#if note}<p role="status">{note}</p>{/if}
  <p>{rows.length} native observations</p>
  {#each rows.slice(0, limit) as row (row.source + ':' + row.app + ':' + row.at)}<p>
      {row.artist} — {row.title} · {row.app} · {row.playing ? 'Playing' : 'Not playing'} · {Math.floor(
        row.position,
      )} / {Math.floor(row.duration)}s · {new Date(row.at).toLocaleString()}
    </p>{/each}
  {#if rows.length > limit}<button onclick={() => (limit += 20)}>Show more</button>{/if}
  {#if rows.length}<button class="danger" disabled={busy} onclick={clear}
      >Clear native observations…</button
    >{/if}
</details>

<style>
p {
  overflow-wrap: anywhere;
}
</style>
