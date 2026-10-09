<script lang="ts">
import { onMount } from 'svelte';
import { get, onLocalChange } from '../../core/storage';
import { clearHistory, deleteHistoryEntry, filterHistory, newestFirst } from '../../core/history';
import { retryEvent } from '../../core/queue';
import { formatRelativeTime, mediaLabel, statusLabel } from '../../ui/format';
import type { ScrobbleEvent } from '../../types';

const PAGE_SIZE = 50;

let all = $state<ScrobbleEvent[]>([]);
let query = $state('');
let page = $state(0);
let confirmingClear = $state(false);

// Newest first: the thing you just watched is the thing you are looking for.
const filtered = $derived(newestFirst(filterHistory(all, query)));
const pageCount = $derived(Math.max(1, Math.ceil(filtered.length / PAGE_SIZE)));
// Only the visible slice is rendered, so a few thousand entries never stall the DOM.
const shown = $derived(filtered.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE));

async function refresh() {
  all = (await get('history')) ?? [];
  page = Math.min(page, pageCount - 1);
}

async function retryOne(id: string) {
  await retryEvent(id);
  await refresh();
}

async function removeOne(id: string) {
  await deleteHistoryEntry(id);
  await refresh();
}

async function removeAll() {
  await clearHistory();
  confirmingClear = false;
  page = 0;
  await refresh();
}

function statusClass(status: ScrobbleEvent['status']): string {
  if (status === 'sent') return 'ok';
  if (status === 'failed') return 'danger';
  if (status === 'queued' || status === 'needs-confirmation') return 'warn';
  return '';
}

onMount(() => {
  void refresh();
  // Synchronous return so Svelte removes the listener when the tab switcher unmounts this.
  return onLocalChange(() => void refresh());
});
</script>

<section class="card">
  <div class="split">
    <h2>History</h2>
    <span class="muted">
      {filtered.length}{query ? ` of ${all.length}` : ''} entries
    </span>
  </div>

  <p class="alert">Deleting here is local only — it never un-scrobbles from a connected service.</p>

  <input
    type="search"
    placeholder="Filter by title…"
    aria-label="Filter history by title"
    bind:value={query}
    oninput={() => (page = 0)}
  />

  {#if filtered.length === 0}
    <p class="empty">{query ? 'Nothing matches that filter.' : 'No scrobbles yet.'}</p>
  {:else}
    <ul>
      {#each shown as entry (entry.id)}
        <li>
          <span class="main">
            <span class="title" title={entry.state.rawTitle}>{entry.state.rawTitle}</span>
            <span class="muted">
              {#if entry.state.creator}{entry.state.creator} ·{/if}
              {mediaLabel(entry.state) ?? entry.state.connectorId} ·
              {formatRelativeTime(entry.createdAt)}
            </span>
          </span>
          <span class="badge {statusClass(entry.status)}">{statusLabel(entry.status)}</span>
          {#if entry.lastError}
            <span class="muted error" title={entry.lastError}>delivery failed</span>
          {/if}
          {#if entry.status === 'failed'}
            <button
              class="ghost retry-btn"
              aria-label="Retry delivery for {entry.state.rawTitle}"
              onclick={() => retryOne(entry.id)}
            >
              Retry
            </button>
          {/if}
          <button
            class="ghost"
            aria-label="Delete {entry.state.rawTitle}"
            onclick={() => removeOne(entry.id)}
          >
            ✕
          </button>
        </li>
      {/each}
    </ul>

    {#if pageCount > 1}
      <nav class="pager">
        <button disabled={page === 0} onclick={() => (page -= 1)}>Prev</button>
        <span class="muted">page {page + 1} of {pageCount}</span>
        <button disabled={page >= pageCount - 1} onclick={() => (page += 1)}>Next</button>
      </nav>
    {/if}

    <div class="danger-zone">
      {#if confirmingClear}
        <span class="muted">Delete all {all.length} local entries? This cannot be undone.</span>
        <button class="danger" onclick={removeAll}>Yes, delete all</button>
        <button class="ghost" onclick={() => (confirmingClear = false)}>Cancel</button>
      {:else}
        <button class="danger" onclick={() => (confirmingClear = true)}>Delete all…</button>
      {/if}
    </div>
  {/if}
</section>

<style>
p {
  margin: 0.4rem 0;
}

input[type='search'] {
  margin: 0.2rem 0 0.5rem;
}

ul {
  list-style: none;
  padding: 0;
  margin: 0;
  display: flex;
  flex-direction: column;
}

li {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.35rem 0;
  border-top: 1px solid var(--border);
}

.main {
  display: flex;
  flex-direction: column;
  min-width: 0;
  flex: 1;
}

.title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.error {
  color: var(--danger);
}

.retry-btn {
  font-size: 0.8rem;
  padding: 0.2rem 0.5rem;
  color: var(--accent);
}

.pager {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  margin-top: 0.75rem;
}

.danger-zone {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  flex-wrap: wrap;
  margin-top: 1rem;
  padding-top: 0.75rem;
  border-top: 1px solid var(--border);
}
</style>
