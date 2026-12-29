<script lang="ts">
import { onMount } from 'svelte';
import PodcastFeeds from './PodcastFeeds.svelte';
import {
  listLongform,
  removeLongform,
  LONGFORM_KEY,
  type LongformRecord,
} from '../../core/longform';
import { onLocalChange } from '../../core/storage';
let rows = $state<LongformRecord[]>([]);
let note = $state('');
let busy = $state(false);
let limit = $state(20);
let disposed = false;
async function refresh() {
  try {
    const data = await listLongform();
    if (!disposed) rows = data;
  } catch {
    if (!disposed) note = 'Unable to read long-form activity.';
  }
}
onMount(() => {
  void refresh();
  const off = onLocalChange(
    () => void refresh(),
    (key) => key === LONGFORM_KEY,
  );
  return () => {
    disposed = true;
    off();
  };
});
async function remove(id: string) {
  if (
    !window.confirm(
      'Remove this local observation? An enabled connector can capture future activity.',
    )
  )
    return;
  busy = true;
  try {
    await removeLongform(id);
    await refresh();
  } catch {
    note = 'Unable to remove observation.';
  } finally {
    busy = false;
  }
}
function exportRows() {
  const items = rows.map(({ owner: _owner, intervals: _intervals, ...row }) => row);
  const url = URL.createObjectURL(
    new Blob(
      [JSON.stringify({ version: 1, provenance: 'local-longform-observation', items }, null, 2)],
      { type: 'application/json' },
    ),
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = 'omniscrobbler-longform.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
</script>

<details class="card" data-longform-activity>
  <summary>Audio, podcasts, audiobook parts, articles and videos · local pilot</summary>
  <p class="muted">
    Configure an exact page with the custom connector wizard in Sites. Audio and video require
    foreground audible playback; articles require foreground content dwell. These are local
    observations, not verified reading or whole-book completion. No provider delivery.
  </p>
  {#if note}<p role="status">{note}</p>{/if}
  <p>{rows.length} observed items</p>
  {#each rows.slice(0, limit) as row (row.id)}
    <div class="stack">
      <strong>{row.title} · {row.category}</strong>
      <p>
        {Math.floor(row.progress * 100)}% last position · {row.category === 'article'
          ? Math.floor(row.dwellMs / 1000)
          : Math.floor(row.intervals.reduce((sum, [a, b]) => sum + b - a, 0))}s observed · {row.qualified
          ? 'Evidence threshold met'
          : 'Partial evidence'}
      </p>
      <a href={row.url} target="_blank" rel="noopener noreferrer">Reopen source</a>
      <button class="danger" disabled={busy} onclick={() => remove(row.id)}
        >Remove observation</button
      >
    </div>
  {/each}
  {#if rows.length > limit}<button onclick={() => (limit += 20)}>Show more</button>{/if}
  {#if rows.length}<button onclick={exportRows}>Export observations JSON</button>{/if}
  <PodcastFeeds />
</details>

<style>
p,
strong {
  overflow-wrap: anywhere;
}
</style>
