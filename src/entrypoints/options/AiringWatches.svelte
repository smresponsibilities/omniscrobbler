<script lang="ts">
import { onMount } from 'svelte';
import { browser } from 'wxt/browser';
import { get, update, onLocalChange } from '../../core/storage';
import {
  AIRING_WATCH_KEY,
  listAiringWatches,
  unwatchAiring,
  watchAiring,
  type AiringWatch,
} from '../../core/airing-watch';
let { id, title }: { id?: number; title?: string } = $props();
let rows = $state<AiringWatch[]>([]);
let busy = $state(false);
let alertsEnabled = $state(false);
let note = $state('');
let disposed = false;
async function refresh() {
  try {
    const [result, settings] = await Promise.all([listAiringWatches(), get('settings')]);
    if (!disposed) {
      rows = result;
      alertsEnabled = settings?.airingAlerts === true;
    }
  } catch {
    if (!disposed) note = 'Unable to load airing watches.';
  }
}
onMount(() => {
  void refresh();
  const off = onLocalChange(
    () => void refresh(),
    (key) => key === AIRING_WATCH_KEY || key === 'settings',
  );
  return () => {
    disposed = true;
    off();
  };
});
async function add() {
  if (id === undefined || !title) return;
  busy = true;
  try {
    await watchAiring(id, title.slice(0, 500));
    await refresh();
    note = 'Watch enabled.';
  } catch {
    note = 'Unable to enable watch.';
  } finally {
    busy = false;
  }
}
async function remove(id: number) {
  busy = true;
  try {
    await unwatchAiring(id);
    await refresh();
    note = 'Watch removed.';
  } catch {
    note = 'Unable to remove watch.';
  } finally {
    busy = false;
  }
}
async function alerts() {
  busy = true;
  const next = !alertsEnabled;
  try {
    if (next && !(await browser.permissions.request({ permissions: ['notifications'] }))) {
      note = 'Permission denied.';
      return;
    }
    await update('settings', (settings) => ({ ...settings, airingAlerts: next }));
    await refresh();
    note = next ? 'Airing alerts enabled.' : 'Airing alerts disabled; schedules remain in Library.';
  } catch {
    note = 'Unable to change airing alerts.';
  } finally {
    busy = false;
  }
}
</script>

<section class="card stack">
  <h2>Automatic airing watches</h2>
  <p class="muted">
    Opt in per confirmed AniList anime from a Library title. Checked at most every 12 hours per
    title and one request per 15 minutes overall while the browser is running. Only the anime ID is
    sent. Remove a watch to stop polling. Scheduled times are not verified release availability.
  </p>
  {#if id !== undefined && title && !rows.some((row) => row.id === id)}
    <button disabled={busy} onclick={add}>Watch this anime's airing schedule</button>
  {/if}
  {#if rows.length}
    <button disabled={busy} onclick={alerts}
      >{alertsEnabled ? 'Disable airing alerts' : 'Enable airing alerts'}</button
    >
    {#each rows as row (row.id)}
      <div class="stack">
        <strong>{row.title}</strong>
        {#if row.error}<p>Last check failed; previous schedule may be stale.</p>
        {:else if row.episode}<p>
            Scheduled episode {row.episode.episode} · {new Date(
              row.episode.airingAt * 1000,
            ).toLocaleString()}
          </p>
        {:else if row.checkedAt}<p>No next episode scheduled.</p>
        {:else}<p>Awaiting first check.</p>{/if}
        {#if row.checkedAt}<p class="muted">
            Last successful check: {new Date(row.checkedAt).toLocaleString()}
          </p>{/if}
        <button disabled={busy} onclick={() => remove(row.id)}>Stop watching</button>
      </div>
    {/each}
  {:else}<p class="muted">No automatic watches enabled.</p>{/if}
  {#if note}<p role="status">{note}</p>{/if}
</section>

<style>
strong,
p {
  overflow-wrap: anywhere;
}
</style>
