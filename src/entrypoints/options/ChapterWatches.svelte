<script lang="ts">
import { onMount } from 'svelte';
import { browser } from 'wxt/browser';
import { onLocalChange } from '../../core/storage';
import { requestDataConsent } from '../../core/data-consent';
import {
  CHAPTER_API,
  CHAPTER_WATCH_KEY,
  addChapterWatch,
  listChapterWatches,
  readChapterWatch,
  removeChapterWatch,
  type ChapterWatch,
} from '../../core/chapter-watch';
let rows = $state<ChapterWatch[]>([]);
let url = $state('');
let language = $state('en');
let label = $state('');
let busy = $state(true);
let note = $state('');
let disposed = false;
async function refresh() {
  try {
    const value = await listChapterWatches();
    if (!disposed) rows = value;
  } catch {
    if (!disposed) note = 'Unable to load chapter watches.';
  }
}
onMount(() => {
  void refresh().finally(() => (busy = false));
  const off = onLocalChange(
    () => void refresh(),
    (key) => key === CHAPTER_WATCH_KEY,
  );
  return () => {
    disposed = true;
    off();
  };
});
async function access() {
  try {
    note = (await browser.permissions.request({ origins: [CHAPTER_API] }))
      ? 'MangaDex API access granted.'
      : 'Access denied.';
  } catch {
    note = 'Unable to grant access.';
  }
}
async function consent() {
  note = (await requestDataConsent('tracker'))
    ? 'Tracker data permission granted.'
    : 'Permission denied.';
}
async function add(event: SubmitEvent) {
  event.preventDefault();
  busy = true;
  try {
    await addChapterWatch(url, language.trim().toLowerCase(), label);
    await refresh();
    note = 'Watch saved. The first successful check sets a baseline.';
  } catch (error) {
    note = error instanceof Error ? error.message : 'Unable to save watch.';
  } finally {
    busy = false;
  }
}
async function change(token: string, remove: boolean) {
  busy = true;
  try {
    if (remove) await removeChapterWatch(token);
    else await readChapterWatch(token);
    await refresh();
  } catch {
    note = 'Unable to update watch.';
  } finally {
    busy = false;
  }
}
</script>

<details class="card">
  <summary>MangaDex chapter watches</summary>
  <p class="muted">
    Explicitly select a title URL and translation language. A check runs at most every 12 hours per
    watch, one per 15 minutes overall, while the browser is open. Only the manga ID and language are
    requested. New chapter numbers appear here; no external chapter sites are visited and no reading
    history is fabricated.
  </p>
  <div class="split">
    <button onclick={access}>Allow MangaDex API access</button><button onclick={consent}
      >Allow tracker data access</button
    >
  </div>
  <form class="stack" onsubmit={add}>
    <label class="field">MangaDex title URL <input type="url" required bind:value={url} /></label>
    <label class="field"
      >Local title label <input required maxlength="200" bind:value={label} /></label
    >
    <label class="field"
      >Translation language code <input required maxlength="8" bind:value={language} /></label
    >
    <button class="primary" type="submit" disabled={busy}>Watch chapters</button>
  </form>
  {#if note}<p role="status">{note}</p>{/if}
  {#each rows as row (row.token)}
    <div class="stack">
      <strong>{row.label} · {row.language}</strong>
      {#if row.error}<p>Last check failed. Previously discovered chapter may be stale.</p>{/if}
      {#if row.latest}<p>{row.unseen ? 'New chapter · ' : ''}Chapter {row.latest.chapter}</p>
        <a
          href={'https://mangadex.org/chapter/' + row.latest.id}
          target="_blank"
          rel="noopener noreferrer">Open chapter on MangaDex</a
        >{:else}<p>
          {row.checkedAt ? 'No matching numeric chapter found.' : 'Waiting for first check.'}
        </p>{/if}
      {#if row.checkedAt}<p class="muted">
          Last successful check: {new Date(row.checkedAt).toLocaleString()}
        </p>{/if}
      <div class="split">
        {#if row.unseen}<button disabled={busy} onclick={() => change(row.token, false)}
            >Mark alert seen</button
          >{/if}<button disabled={busy} onclick={() => change(row.token, true)}
          >Stop watching</button
        >
      </div>
    </div>
  {/each}
</details>

<style>
p,
strong {
  overflow-wrap: anywhere;
}
</style>
