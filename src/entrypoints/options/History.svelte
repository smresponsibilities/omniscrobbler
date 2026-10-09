<script lang="ts">
import { onMount } from 'svelte';
import { get, onLocalChange } from '../../core/storage';
import {
  clearHistory,
  correctHistoryEntry,
  deleteHistoryEntry,
  filterHistory,
  filterHistoryByPeriod,
  newestFirst,
} from '../../core/history';
import { retryEvent } from '../../core/queue';
import { formatRelativeTime, mediaLabel, statusLabel } from '../../ui/format';
import type { ScrobbleEvent } from '../../types';

const PAGE_SIZE = 50;

let all = $state<ScrobbleEvent[]>([]);
let query = $state('');
let sinceDate = $state('');
let untilDate = $state('');
let page = $state(0);
let confirmingClear = $state(false);

let editingId = $state<string | null>(null);
let editSeason = $state<number | undefined>();
let editEpisode = $state<number | undefined>();
let editChapter = $state<number | undefined>();

function startEdit(entry: ScrobbleEvent) {
  editingId = entry.id;
  editSeason = entry.state.season;
  editEpisode = entry.state.episode;
  editChapter = entry.state.chapter;
}

function cancelEdit() {
  editingId = null;
}

async function saveEdit(id: string) {
  await correctHistoryEntry(id, {
    season:
      editSeason !== undefined && !Number.isNaN(Number(editSeason))
        ? Number(editSeason)
        : undefined,
    episode:
      editEpisode !== undefined && !Number.isNaN(Number(editEpisode))
        ? Number(editEpisode)
        : undefined,
    chapter:
      editChapter !== undefined && !Number.isNaN(Number(editChapter))
        ? Number(editChapter)
        : undefined,
  });
  editingId = null;
  await refresh();
}

const byPeriod = $derived(
  filterHistoryByPeriod(all, {
    since: sinceDate ? new Date(`${sinceDate}T00:00:00`).getTime() : undefined,
    until: untilDate ? new Date(`${untilDate}T23:59:59.999`).getTime() : undefined,
  }),
);

// Newest first: the thing you just watched is the thing you are looking for.
const filtered = $derived(newestFirst(filterHistory(byPeriod, query)));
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

  <div class="filters">
    <input
      type="search"
      placeholder="Filter by title…"
      aria-label="Filter history by title"
      bind:value={query}
      oninput={() => (page = 0)}
    />
    <label class="date-filter">
      From
      <input
        type="date"
        aria-label="Filter history from date"
        bind:value={sinceDate}
        oninput={() => (page = 0)}
      />
    </label>
    <label class="date-filter">
      To
      <input
        type="date"
        aria-label="Filter history to date"
        bind:value={untilDate}
        oninput={() => (page = 0)}
      />
    </label>
  </div>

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
          {#if editingId === entry.id}
            <span class="edit-inputs">
              {#if entry.state.kind === 'manga' || entry.state.kind === 'novel'}
                <label class="edit-field">
                  Ch:
                  <input
                    type="number"
                    step="any"
                    bind:value={editChapter}
                    aria-label="Edit chapter"
                  />
                </label>
              {:else}
                <label class="edit-field">
                  S:
                  <input type="number" min="0" bind:value={editSeason} aria-label="Edit season" />
                </label>
                <label class="edit-field">
                  Ep:
                  <input type="number" min="0" bind:value={editEpisode} aria-label="Edit episode" />
                </label>
              {/if}
              <button class="primary save-btn" onclick={() => saveEdit(entry.id)}>Save</button>
              <button class="ghost cancel-btn" onclick={cancelEdit}>Cancel</button>
            </span>
          {:else}
            {#if entry.corrected}
              <span class="badge ok">corrected</span>
            {:else}
              <span class="badge {statusClass(entry.status)}">{statusLabel(entry.status)}</span>
            {/if}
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
              class="ghost edit-btn"
              aria-label="Edit position for {entry.state.rawTitle}"
              onclick={() => startEdit(entry)}
            >
              Edit
            </button>
            <button
              class="ghost"
              aria-label="Delete {entry.state.rawTitle}"
              onclick={() => removeOne(entry.id)}
            >
              ✕
            </button>
          {/if}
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

.filters {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  align-items: center;
  margin: 0.2rem 0 0.5rem;
}

.filters input[type='search'] {
  flex: 1;
  min-width: 140px;
}

.date-filter {
  display: flex;
  align-items: center;
  gap: 0.3rem;
  font-size: 0.85rem;
  color: var(--muted);
}

.date-filter input {
  font-size: 0.8rem;
  padding: 0.2rem 0.4rem;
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

.retry-btn,
.edit-btn {
  font-size: 0.8rem;
  padding: 0.2rem 0.5rem;
  color: var(--accent);
}

.edit-inputs {
  display: flex;
  align-items: center;
  gap: 0.35rem;
}

.edit-field {
  display: flex;
  align-items: center;
  gap: 0.2rem;
  font-size: 0.8rem;
  color: var(--muted);
}

.edit-field input {
  width: 45px;
  font-size: 0.8rem;
  padding: 0.15rem 0.3rem;
}

.save-btn,
.cancel-btn {
  font-size: 0.75rem;
  padding: 0.15rem 0.4rem;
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
