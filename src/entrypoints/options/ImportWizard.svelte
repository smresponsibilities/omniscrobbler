<script lang="ts">
import { onDestroy } from 'svelte';
import {
  buildMigrationReview,
  type MigrationFormat,
  type MigrationReview,
} from '../../core/migration-review';
import type { DateOrder } from '../../core/netflix-import';
let { onrestored }: { onrestored: () => Promise<void> } = $props();
let format = $state<MigrationFormat>('netflix');
let order = $state<DateOrder>('mdy');
let preview = $state.raw<MigrationReview>();
let receipt = $state.raw<Awaited<ReturnType<MigrationReview['apply']>>>();
let status = $state('');
let busy = $state(false);
let disposed = false;
onDestroy(() => {
  disposed = true;
});
function resetPreview() {
  preview = undefined;
  status = '';
}
async function choose(file?: File) {
  resetPreview();
  if (!file || busy) return;
  busy = true;
  try {
    const proposed = await buildMigrationReview(format, file, order);
    if (!disposed) preview = proposed;
  } catch (error) {
    if (!disposed) status = error instanceof Error ? error.message : 'Could not review the file.';
  } finally {
    if (!disposed) busy = false;
  }
}
async function apply() {
  const proposed = preview;
  if (!proposed?.titles.length || busy || disposed) return;
  busy = true;
  resetPreview();
  try {
    const result = await proposed.apply();
    if (disposed) return;
    receipt = result;
    status = result.added + ' records imported locally.';
    if (proposed.destination === 'journal') await onrestored();
  } catch (error) {
    if (!disposed)
      status = error instanceof Error ? error.message : 'Could not complete the import.';
  } finally {
    if (!disposed) busy = false;
  }
}
async function undo() {
  const current = receipt;
  if (!current?.added || busy || disposed) return;
  if (!window.confirm('Undo the most recent migration import?')) return;
  busy = true;
  try {
    await current.undo();
    if (disposed) return;
    receipt = undefined;
    preview = undefined;
    status = 'Migration import undone.';
    await onrestored();
  } catch (error) {
    if (!disposed) status = error instanceof Error ? error.message : 'Could not undo the import.';
  } finally {
    if (!disposed) busy = false;
  }
}
</script>

<details class="card">
  <summary>Review a migration file</summary>
  <p class="muted">
    Review before importing. Netflix and YouTube stay in local viewing activity; the other formats
    add Journal works. Nothing is sent. This screen can undo the most recent successful batch while
    it remains open.
  </p>
  <label class="field">
    Migration source
    <select bind:value={format} onchange={resetPreview} disabled={busy}>
      <option value="netflix">Netflix viewing activity CSV</option>
      <option value="youtube">YouTube Takeout JSON</option>
      <option value="letterboxd">Letterboxd CSV</option>
      <option value="mal">MyAnimeList XML</option>
      <option value="goodreads">Goodreads CSV</option>
    </select>
  </label>
  {#if format === 'netflix'}
    <label class="field">
      Netflix date order
      <select bind:value={order} onchange={resetPreview} disabled={busy}>
        <option value="mdy">Month / day / year</option>
        <option value="dmy">Day / month / year</option>
      </select>
    </label>
  {/if}
  <label class="field">
    Migration file
    <input
      type="file"
      accept={format === 'youtube' ? '.json' : format === 'mal' ? '.xml' : '.csv'}
      disabled={busy}
      onchange={(event) => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        void choose(file);
      }}
    />
  </label>
  {#if preview}
    <p>{preview.titles.length} new · {preview.skipped} skipped</p>
    {#if preview.titles.length}
      <ul>
        {#each preview.titles.slice(0, 20) as title}<li>{title}</li>{/each}
      </ul>
      {#if preview.titles.length > 20}<p>Showing the first 20 new records.</p>{/if}
      <button disabled={busy} onclick={apply}>Import reviewed records</button>
    {/if}
  {/if}
  {#if receipt?.added}<button disabled={busy} onclick={undo}>Undo last migration import</button
    >{/if}
  <p role="status">{status}</p>
</details>
