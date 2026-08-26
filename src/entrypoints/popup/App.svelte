<script lang="ts">
import { browser } from 'wxt/browser';
import { onMount } from 'svelte';
import { get } from '../../core/storage';
import Confirm from './Confirm.svelte';
import { disableSite, enableSite, originPattern, trackedSites } from '../../core/site-toggle';
import type { ScrobbleEvent, TrackerSession } from '../../types';

let session = $state<TrackerSession | null>(null);
let history = $state<ScrobbleEvent[]>([]);
let pattern = $state<string | null>(null);
let tracked = $state(false);

async function refreshSessionData() {
  session = (await get('session')) ?? null;
  const all = (await get('history')) ?? [];
  history = all.slice(-10).reverse();
}

onMount(async () => {
  await refreshSessionData();
  // The popup lives above the page; the active tab's origin drives the toggle.
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (tab?.url) {
    pattern = originPattern(tab.url);
    tracked = (await trackedSites()).includes(pattern);
  }
  browser.storage.onChanged.addListener(refreshSessionData);
});

function percent(progress: number): string {
  return `${Math.round(progress * 100)}%`;
}
</script>

<main>
  {#if pattern}
    <label class="toggle">
      <input
        type="checkbox"
        checked={tracked}
        onchange={async (event) => {
          if (event.currentTarget.checked) {
            tracked = await enableSite(pattern!);
          } else {
            await disableSite(pattern!);
            tracked = false;
          }
        }}
      />
      Track this site
    </label>
  {/if}

  {#if session}
    <section>
      <h2>Now playing</h2>
      <p class="title">{session.rawTitle}</p>
      {#if session.episode !== undefined}
        <p class="meta">S{session.season ?? 1}E{session.episode}</p>
      {:else if session.chapter !== undefined}
        <p class="meta">Chapter {session.chapter}</p>
      {/if}
      <progress max={1} value={session.bestProgress}></progress>
      <span class="meta">{percent(session.bestProgress)}</span>
    </section>
  {:else}
    <section><p class="meta">Nothing playing.</p></section>
  {/if}

  <section>
    <h2>Recent</h2>
    {#if history.length === 0}
      <p class="meta">No scrobbles yet.</p>
    {:else}
      <ul>
        {#each history as event (event.id)}
          <li>
            {event.state.rawTitle}
            <span class="meta">{percent(event.state.progress)}</span>
          </li>
        {/each}
      </ul>
    {/if}
  </section>
  <Confirm />
</main>

<style>
main {
  min-width: 300px;
  padding: 0.75rem;
  font-family: system-ui, sans-serif;
}
h2 {
  font-size: 0.8rem;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: #666;
  margin: 0.5rem 0 0.25rem;
}
.toggle {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  font-weight: 600;
}
.title {
  margin: 0;
  font-weight: 600;
}
.meta {
  color: #666;
  font-size: 0.8rem;
}
progress {
  width: 100%;
}
ul {
  list-style: none;
  margin: 0;
  padding: 0;
}
li {
  display: flex;
  justify-content: space-between;
  padding: 0.15rem 0;
}
</style>
