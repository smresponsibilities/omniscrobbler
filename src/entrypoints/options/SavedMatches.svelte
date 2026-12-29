<script lang="ts">
import { clearSavedMatches, listSavedMatches, removeSavedMatch } from '../../core/saved-matches';

let open = $state(false);
let rows = $state.raw<Awaited<ReturnType<typeof listSavedMatches>>>([]);
let loaded = $state(false);
let busy = $state(false);
let confirmReset = $state(false);
let forgetKey = $state<string | null>(null);
let note = $state('');
const staleReview =
  'Saved decisions changed since review. Nothing was forgotten. Review the refreshed list.';
let query = $state('');
let limit = $state(20);
const filtered = $derived(
  rows.filter((row) =>
    (row.label + ' ' + row.detail).toLowerCase().includes(query.trim().toLowerCase()),
  ),
);

async function refresh() {
  busy = true;
  note = '';
  try {
    rows = await listSavedMatches();
    loaded = true;
  } catch {
    loaded = false;
    rows = [];
    note = 'Unable to load saved matches.';
  } finally {
    busy = false;
  }
}

async function forget(key: string) {
  if (busy || !loaded) return;
  busy = true;
  note = '';
  forgetKey = null;
  try {
    const removed = await removeSavedMatch(key, rows);
    await refresh();
    if (loaded) {
      note = removed ? 'Decision forgotten. Automatic matching may run again.' : staleReview;
    }
  } catch {
    note = 'Unable to forget this decision.';
  } finally {
    busy = false;
  }
}

async function reset() {
  if (busy || !loaded) return;
  busy = true;
  note = '';
  confirmReset = false;
  try {
    const removed = await clearSavedMatches(rows);
    await refresh();
    if (loaded)
      note = removed
        ? 'Saved matching decisions cleared. History and accounts were kept.'
        : staleReview;
  } catch {
    note = 'Unable to clear all matching decisions. Refresh and try again.';
  } finally {
    busy = false;
  }
}
</script>

<section class="card">
  <h2>Saved matching decisions</h2>
  <p class="muted">
    Review remembered matches and exclusions. Resetting them does not change history.
  </p>
  <button
    class="ghost"
    aria-expanded={open}
    disabled={busy}
    onclick={() => {
      open = !open;
      if (open) void refresh();
      else {
        confirmReset = false;
        forgetKey = null;
      }
    }}
  >
    {open ? 'Hide saved matches' : 'Review saved matches'}
  </button>
  {#if open}
    {#if note}<p role="status">{note}</p>{/if}
    {#if busy}
      <p class="muted" role="status">Loading…</p>
    {:else if !loaded}
      <button class="ghost" onclick={refresh}>Retry loading saved matches</button>
    {:else}
      {#if rows.length === 0}
        <p class="muted">No saved matching decisions.</p>
      {:else}
        <input
          type="search"
          aria-label="Filter saved matches"
          placeholder="Filter saved matches"
          bind:value={query}
          oninput={() => (limit = 20)}
        />
        <ul>
          {#each filtered.slice(0, limit) as row (row.key)}
            <li>
              <strong>{row.label}</strong>
              <span class="muted detail">{row.detail}</span>
              {#if forgetKey === row.key}
                <button class="ghost" onclick={() => void forget(row.key)}>Forget decision</button>
                <button class="ghost" onclick={() => (forgetKey = null)}>Cancel</button>
              {:else}
                <button
                  class="ghost"
                  aria-label={'Forget ' + row.label}
                  onclick={() => (forgetKey = row.key)}>Forget…</button
                >
              {/if}
            </li>
          {/each}
        </ul>
        {#if filtered.length === 0}<p class="muted">No matching decisions.</p>{/if}
        {#if filtered.length > limit}
          <button class="ghost" onclick={() => (limit += 20)}>Show more</button>
        {/if}
      {/if}
      {#if confirmReset}
        <p>Forget all saved matches, not-media choices and automatic matching caches?</p>
        <button class="ghost" onclick={() => void reset()}>Clear all matching decisions</button>
        <button class="ghost" onclick={() => (confirmReset = false)}>Cancel</button>
      {:else}
        <button class="ghost" onclick={() => (confirmReset = true)}
          >Reset matching decisions…</button
        >
      {/if}
    {/if}
  {/if}
</section>

<style>
ul {
  list-style: none;
  padding: 0;
}
li {
  padding: 0.5rem 0;
  border-bottom: 1px solid var(--border);
}
.detail {
  display: block;
  overflow-wrap: anywhere;
}
</style>
