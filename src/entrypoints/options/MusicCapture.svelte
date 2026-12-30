<script lang="ts">
import { onMount } from 'svelte';
import ListenBrainzDelivery from './ListenBrainzDelivery.svelte';
import LastfmDelivery from './LastfmDelivery.svelte';
import MalojaDelivery from './MalojaDelivery.svelte';
import { get, update, onLocalChange } from '../../core/storage';
import {
  listObservedListens,
  clearObservedListens,
  MUSIC_KEY,
  ObservedMusicReviewChangedError,
} from '../../core/music-capture';
import { enableSites } from '../../core/site-toggle';
import type { ObservedListen } from '../../core/music-observation';
import { malojaMusicFile } from '../../core/maloja-export';
let enabled = $state(false);
let rows = $state<ObservedListen[]>([]);
let busy = $state(true);
let notice = $state('');
let error = $state('');
let limit = $state(20);
let disposed = false;
async function refresh() {
  try {
    const [settings, listens] = await Promise.all([get('settings'), listObservedListens()]);
    if (!disposed) {
      enabled = settings?.musicCapture === true;
      rows = listens;
    }
  } catch {
    if (!disposed) error = 'Unable to read local music history.';
  }
}
onMount(() => {
  void refresh().finally(() => (busy = false));
  const off = onLocalChange(
    () => void refresh(),
    (key) => key === MUSIC_KEY || key === 'settings',
  );
  return () => {
    disposed = true;
    off();
  };
});
async function toggle() {
  busy = true;
  error = '';
  notice = '';
  const next = !enabled;
  try {
    if (next && !(await enableSites(['https://music.youtube.com/*']))) {
      error = 'YouTube Music site permission was not granted.';
      return;
    }
    await update('settings', (settings) => ({ ...settings, musicCapture: next }));
    await refresh();
    notice = next
      ? 'Local music capture enabled.'
      : 'Music capture disabled. Existing history remains.';
  } catch {
    error = 'Unable to change music capture.';
  } finally {
    busy = false;
  }
}
function downloadMusicFile(name: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function download() {
  downloadMusicFile(
    'omniscrobbler-observed-music.json',
    JSON.stringify({ version: 1, provenance: 'observed-local-music', listens: rows }, null, 2),
  );
}
async function downloadMaloja() {
  if (busy) return;
  busy = true;
  error = '';
  notice = '';
  try {
    const latest = await listObservedListens();
    if (disposed) return;
    const file = malojaMusicFile(latest);
    downloadMusicFile(file.filename, file.content);
    notice = 'Maloja export downloaded. No listens were sent.';
  } catch {
    if (!disposed) error = 'Could not export observed music for Maloja. No file was created.';
  } finally {
    busy = false;
  }
}
async function clear() {
  if (busy || !rows.length) return;
  // Copy before opening the dialog; other contexts or capture may add data while it is open.
  const reviewed = $state.snapshot(rows);
  if (
    !window.confirm(
      'Clear ' +
        reviewed.length +
        ' locally observed music ' +
        (reviewed.length === 1 ? 'listen?' : 'listens?') +
        ' Imported music history remains unchanged.',
    )
  )
    return;
  busy = true;
  error = '';
  notice = '';
  try {
    await clearObservedListens(reviewed);
    await refresh();
    notice = 'Local observed music cleared.';
  } catch (cause) {
    if (cause instanceof ObservedMusicReviewChangedError) await refresh();
    error = cause instanceof Error ? cause.message : 'Unable to clear local music.';
  } finally {
    busy = false;
  }
}
</script>

<section class="card stack">
  <h2>Local YouTube Music capture · pilot</h2>
  <p class="muted">
    Off by default. Only exact YouTube Music watch pages with matching player metadata and audible
    playback qualify. At least half of the track or four minutes must be observed; tracks of 30
    seconds or less are excluded. Music provider delivery requires separate explicit authorization.
    Browser support varies.
  </p>
  <button class="primary" disabled={busy} onclick={toggle}
    >{enabled ? 'Disable music capture' : 'Enable music capture'}</button
  >
  {#if error}<p role="alert">{error}</p>{/if}
  {#if notice}<p role="status">{notice}</p>{/if}
  <p>{rows.length} locally observed listens</p>
  {#each rows.slice(0, limit) as row (row.id)}
    <p>
      {row.artist} — {row.title} · {Math.floor(row.observedSeconds)}s observed · {new Date(
        row.listenedAt,
      ).toLocaleString()}
    </p>
  {/each}
  {#if rows.length > limit}<button class="ghost" onclick={() => (limit += 20)}>Show more</button
    >{/if}
  {#if rows.length}
    <button disabled={busy} onclick={download}>Export observed music JSON</button>
    <button disabled={busy} onclick={downloadMaloja}>Download Maloja import file</button>
    <p class="muted">
      The Maloja file includes the track names, artists and listening times in observed music.
      Nothing is uploaded. Maloja may adjust listens that share the same second during import.
    </p>
    <button class="danger" disabled={busy} onclick={clear}>Clear observed music…</button>
    <MalojaDelivery {rows} />
  {/if}
</section>

<ListenBrainzDelivery {rows} />
<LastfmDelivery {rows} />

<style>
p {
  overflow-wrap: anywhere;
}
</style>
