<script lang="ts">
import { onMount } from 'svelte';
import { get } from '../../core/storage';
import { accountRows, type AccountRow } from '../../core/account-state';
import { registry } from '../../backends';
import type { ScrobbleEvent } from '../../types';
import KitsuConnect from './KitsuConnect.svelte';
import NeoDBConnect from './NeoDBConnect.svelte';

let rows = $state<AccountRow[]>([]);
let busy = $state<string | null>(null);

async function refresh() {
  const history = (await get('history')) ?? [];
  rows = await accountRows(registry, history);
}

function row(id: string): AccountRow {
  return rows.find((r) => r.id === id)!;
}

async function connect(id: string) {
  busy = id;
  try {
    await registry.find((backend) => backend.id === id)?.connect();
  } catch (error) {
    // Surface the failure instead of leaving a stale connected badge.
    rows = rows.map((r) =>
      r.id === id ? { ...r, lastError: error instanceof Error ? error.message : String(error) } : r,
    );
  }
  busy = null;
  await refresh();
}

async function disconnect(id: string) {
  busy = id;
  try {
    await registry.find((backend) => backend.id === id)?.disconnect();
  } finally {
    busy = null;
    await refresh();
  }
}

function when(timestamp?: number): string {
  return timestamp ? new Date(timestamp).toLocaleString() : 'never';
}

onMount(refresh);
</script>

<section>
  <h2>Accounts</h2>
  {#if rows.length === 0}
    <p class="empty">No backends registered.</p>
  {:else}
    <ul>
      {#each rows as entry (entry.id)}
        <li>
          <span class="name">{entry.id}</span>
          <span class="state" class:connected={entry.connected}>
            {#if entry.connected}
              {entry.accountName ?? 'connected'}
            {:else}
              not connected
            {/if}
          </span>
          <span class="meta">last delivery: {when(entry.lastDeliveryAt)}</span>
          {#if entry.lastError && !entry.connected}
            <span class="error" title={entry.lastError}>error</span>
          {:else if entry.lastError}
            <span class="meta error" title={entry.lastError}>{entry.lastError}</span>
          {/if}
          {#if entry.connected}
            <button disabled={busy === entry.id} onclick={() => disconnect(entry.id)}>
              Disconnect
            </button>
          {:else if entry.id === 'kitsu'}
            <div class="kitsu-container">
              <KitsuConnect onsuccess={refresh} />
            </div>
          {:else if entry.id === 'neodb'}
            <div class="neodb-container">
              <NeoDBConnect onsuccess={refresh} />
            </div>
          {:else}
            <button
              disabled={busy === entry.id}
              hidden={!['trakt', 'anilist', 'simkl', 'mal'].includes(entry.id)}
              onclick={() => connect(entry.id)}
            >
              Connect
            </button>
          {/if}
        </li>
      {/each}
    </ul>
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
ul {
  list-style: none;
  padding: 0;
}
li {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  padding: 0.3rem 0;
}
.name {
  font-weight: 600;
  min-width: 5rem;
}
.state.connected {
  color: #2a7;
}
.state:not(.connected) {
  color: #999;
}
.meta,
.empty {
  color: #888;
  font-size: 0.8rem;
}
.error {
  color: #b00;
  font-size: 0.8rem;
  cursor: help;
}
</style>
