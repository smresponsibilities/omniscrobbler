<script lang="ts">
import { onDestroy, onMount } from 'svelte';
import {
  clearPlaylistCache,
  loadPlaylistCache,
  savePlaylistCache,
} from '../../core/playlist-cache';
import { browser } from 'wxt/browser';
import { requestDataConsent } from '../../core/data-consent';
import { discoverPlaylist, PLAYLIST_API, type PlaylistVideo } from '../../core/playlist-preview';
let url = $state('');
let key = $state('');
let rows = $state<PlaylistVideo[]>([]);
let note = $state('');
let busy = $state(false);
let keep = $state(false);
let cachedAt = $state<number | undefined>();
let revision = 0;
let expiry: ReturnType<typeof setTimeout> | undefined;
function clear() {
  revision++;
  rows = [];
  key = '';
  note = '';
  busy = false;
  if (expiry !== undefined) clearTimeout(expiry);
  expiry = undefined;
}
onDestroy(clear);
onMount(() => {
  const version = revision;
  void loadPlaylistCache()
    .then((value) => {
      if (version !== revision || !value) return;
      url = 'https://www.youtube.com/playlist?list=' + value.id;
      rows = value.videos;
      cachedAt = value.fetchedAt;
      note = 'Saved discovery preview; not a permanent course import.';
      expiry = setTimeout(
        clear,
        Math.max(0, Math.min(15 * 60 * 1000, value.fetchedAt + 24 * 3600000 - Date.now())),
      );
    })
    .catch(() => {});
});
async function forget() {
  clear();
  cachedAt = undefined;
  try {
    await clearPlaylistCache();
    note = 'Saved discovery deleted.';
  } catch {
    note = 'Unable to delete saved discovery.';
  }
}
async function host() {
  try {
    note = (await browser.permissions.request({ origins: [PLAYLIST_API] }))
      ? 'YouTube API access granted.'
      : 'Permission denied.';
  } catch {
    note = 'Unable to grant access.';
  }
}
async function consent() {
  note = (await requestDataConsent('tracker'))
    ? 'Tracker data access granted.'
    : 'Permission denied.';
}
async function preview() {
  const version = ++revision;
  busy = true;
  rows = [];
  note = '';
  if (expiry !== undefined) clearTimeout(expiry);
  try {
    const result = await discoverPlaylist(url.trim(), key.trim());
    if (version !== revision) return;
    if (keep) {
      await savePlaylistCache(url.trim(), result);
      if (version !== revision) return;
      cachedAt = Date.now();
    }
    rows = result.videos;
    note = result.truncated
      ? 'First 250 items maximum; more pages exist.'
      : rows.length + ' available video entries.';
    expiry = setTimeout(clear, 15 * 60 * 1000);
  } catch {
    if (version === revision)
      note = 'Unable to discover playlist. Check permissions, key, quota and visibility.';
  } finally {
    if (version === revision) {
      busy = false;
      key = '';
    }
  }
}
</script>

<details class="card">
  <summary>Live YouTube playlist discovery</summary>
  <p class="muted">
    Use your own enabled YouTube Data API key to inspect a public playlist. Results are transient,
    capped at five pages. Optionally retain one discovery preview locally for up to 24 hours. No API
    data is copied into persistent courses. Use user-owned playlist CSV or manually curated lesson
    links for durable learning records.
  </p>
  <div class="split">
    <button disabled={busy} onclick={host}>Allow YouTube API access</button><button
      disabled={busy}
      onclick={consent}>Allow tracker data access</button
    >
  </div>
  <label class="field"
    >Public playlist URL <input type="url" bind:value={url} disabled={busy} /></label
  >
  <label class="field"
    >YouTube API key <input
      type="password"
      autocomplete="off"
      bind:value={key}
      disabled={busy}
    /></label
  >
  <label
    ><input type="checkbox" bind:checked={keep} disabled={busy} /> Keep one discovery preview for up to
    24 hours</label
  >
  {#if cachedAt}<p>
      Saved preview: {new Date(cachedAt).toLocaleString()} · expires within 24 hours.
    </p>{/if}
  <button disabled={busy} onclick={forget}>Delete saved discovery</button>
  <div class="split">
    <button class="primary" disabled={busy || !key || !url} onclick={preview}
      >Discover playlist</button
    ><button onclick={clear}>Clear preview</button>
  </div>
  {#if note}<p role="status">{note}</p>{/if}
  {#each rows as row (row.id)}<p>
      <a
        href={'https://www.youtube.com/watch?v=' + row.id}
        target="_blank"
        rel="noopener noreferrer">{row.title}</a
      >
    </p>{/each}
  <p>
    <a href="https://www.youtube.com/t/terms" target="_blank" rel="noopener noreferrer"
      >YouTube Terms</a
    >
    ·
    <a href="https://policies.google.com/privacy" target="_blank" rel="noopener noreferrer"
      >Google Privacy Policy</a
    >
  </p>
</details>

<style>
p {
  overflow-wrap: anywhere;
}
</style>
