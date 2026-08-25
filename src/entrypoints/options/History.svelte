<script lang="ts">
import { onMount } from 'svelte';
import { browser } from 'wxt/browser';
import { get } from '../../core/storage';
import { clearHistory, deleteHistoryEntry, filterHistory } from '../../core/history';
import type { ScrobbleEvent } from '../../types';

const PAGE_SIZE = 50;

let all = $state<ScrobbleEvent[]>([]);
let query = $state('');
let page = $state(0);

const filtered = $derived(filterHistory(all, query));
const pageCount = $derived(Math.max(1, Math.ceil(filtered.length / PAGE_SIZE)));
// Only the visible slice is rendered, so a few thousand entries never stall the DOM.
const shown = $derived(filtered.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE));

async function refresh() {
  all = (await get('history')) ?? [];
  page = Math.min(page, pageCount - 1);
}

function when(event: ScrobbleEvent): string {
  return new Date(event.createdAt).toLocaleString();
}

onMount(async () => {
  await refresh();
  browser.storage.onChanged.addListener((_changes, area) => {
    if (area === 'local') void refresh();
  });
});
</script>

<section>
  <h2>History <span class="meta">({filtered.length})</span></h2>
  <p class="warning">
    Deleting here is local only — it never un-scrobbles to any connected service.
  </p>

  <input
    type="search"
    placeholder="Filter by title…"
    bind:value={query}
    oninput={() => (page = 0)}
  />

  {#if filtered.length === 0}
    <p class="empty">{query ? 'Nothing matches.' : 'No scrobbles yet.'}</p>
  {:else}
    <ul>
      {#each shown as entry (entry.id)}
        <li>
          <span>{entry.state.rawTitle}</span>
          <span class="meta">{when(entry)}</span>
          <button onclick={() => deleteHistoryEntry(entry.id)}>Delete</button>
        </li>
      {/each}
    </ul>
    {#if pageCount > 1}
      <nav>
        <button disabled={page === 0} onclick={() => (page -= 1)}>Prev</button>
        <span class="meta">page {page + 1} of {pageCount}</span>
        <button disabled={page >= pageCount - 1} onclick={() => (page += 1)}>Next</button>
      </nav>
    {/if}
    <button class="danger" onclick={() => clearHistory()}>Delete all</button>
  {/if}
</section>

<style>
section {
  margin-top: 1.5rem;
}
h2 {
  font-size: 0.85rem;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: #666;
}
.warning {
  color: #8a6d3b;
  font-size: 0.8rem;
}
input {
  width: 100%;
  padding: 0.35rem;
  margin-bottom: 0.5rem;
}
ul {
  list-style: none;
  padding: 0;
}
li {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 0.75rem;
  padding: 0.2rem 0;
}
nav {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  margin-top: 0.5rem;
}
.empty,
.meta {
  color: #888;
  font-size: 0.8rem;
}
.danger {
  margin-top: 0.75rem;
  color: #b00;
}
</style>
