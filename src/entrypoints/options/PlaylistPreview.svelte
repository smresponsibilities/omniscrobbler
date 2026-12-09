<script lang="ts">
import { onDestroy } from 'svelte';
import { browser } from 'wxt/browser';
import { requestDataConsent } from '../../core/data-consent';
import { discoverPlaylist, PLAYLIST_API, type PlaylistVideo } from '../../core/playlist-preview';
let url = $state('');
let key = $state('');
let rows = $state<PlaylistVideo[]>([]);
let note = $state('');
let busy = $state(false);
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
  <summary>Live YouTube playlist discovery · view only</summary>
  <p class="muted">
    Use your own enabled YouTube Data API key to inspect a public playlist. Results are transient,
    capped at five pages, and cleared after 15 minutes or when leaving this view. No API data is
    copied into persistent courses. Use user-owned playlist CSV or manually curated lesson links for
    durable learning records.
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
