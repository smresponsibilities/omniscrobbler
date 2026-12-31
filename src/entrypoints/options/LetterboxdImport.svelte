<script lang="ts">
import { onDestroy } from 'svelte';
import { changeJournal, readJournal } from '../../core/journal';
import {
  commitLetterboxd,
  readLetterboxdFile,
  reviewLetterboxd,
  undoLetterboxd,
  type LetterboxdFile,
  type LetterboxdReview,
  type LetterboxdReceipt,
} from '../../core/letterboxd-restore';

let { onrestored }: { onrestored: () => Promise<void> } = $props();
let incoming = $state.raw<LetterboxdFile>();
let preview = $state.raw<LetterboxdReview>();
let last = $state.raw<readonly LetterboxdReceipt[]>([]);
let note = $state('');
let busy = $state(false);
let disposed = false;
onDestroy(() => {
  disposed = true;
});
async function choose(file?: File) {
  if (!file || busy || disposed) return;
  note = '';
  busy = true;
  incoming = undefined;
  preview = undefined;
  try {
    const rows = await readLetterboxdFile(file);
    const review = reviewLetterboxd(await readJournal(), rows);
    if (!disposed) {
      incoming = rows;
      preview = review;
    }
  } catch {
    if (!disposed) note = 'Could not review this Letterboxd CSV. Nothing changed.';
  } finally {
    if (!disposed) busy = false;
  }
}
async function apply() {
  const input = incoming,
    reviewed = preview;
  if (!input || !reviewed?.add.length || busy || disposed) return;
  busy = true;
  incoming = undefined;
  preview = undefined;
  try {
    let added: LetterboxdReceipt[] = [];
    await changeJournal((data) => {
      const result = commitLetterboxd(data, input, reviewed);
      added = result.added;
      return result.data;
    });
    if (!disposed) {
      last = added;
      note = added.length + ' films imported locally. Nothing sent.';
      await onrestored();
    }
  } catch {
    if (!disposed) note = 'The reviewed import could not be applied. Preview again.';
  } finally {
    if (!disposed) busy = false;
  }
}
async function undo() {
  const receipt = last;
  if (
    !receipt.length ||
    busy ||
    disposed ||
    !window.confirm('Undo the most recent Letterboxd import?')
  )
    return;
  busy = true;
  try {
    await changeJournal((data) => undoLetterboxd(data, receipt));
    if (!disposed) {
      last = [];
      note = 'Letterboxd import undone.';
      await onrestored();
    }
  } catch {
    if (!disposed) note = 'An imported film changed or has dependent entries. Nothing removed.';
  } finally {
    if (!disposed) busy = false;
  }
}
</script>

<details class="card">
  <summary>Import Letterboxd film CSV</summary>
  <p class="muted">
    Preview titled films with known years. Existing titles and conflicting years are skipped.
    Watched dates are notes, not timed sessions. URLs, reviews, and ratings are not imported.
  </p>
  <label
    >Letterboxd film CSV
    <input
      type="file"
      accept=".csv,text/csv"
      disabled={busy}
      onchange={(event) => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        void choose(file);
      }}
    />
  </label>
  {#if preview}
    <p>{preview.add.length} new films · {preview.skipped} skipped</p>
    {#if preview.add.length}
      <details>
        <summary>Review films and years</summary>
        <ul>
          {#each preview.add as film (film.year)}
            <li>{film.title} · {film.year}</li>
          {/each}
        </ul>
      </details>
      <button class="primary" disabled={busy} onclick={apply}>Import reviewed films</button>
    {/if}
    <button
      class="ghost"
      onclick={() => {
        incoming = undefined;
        preview = undefined;
      }}>Discard Letterboxd preview</button
    >
  {/if}
  {#if last.length}<button class="ghost" disabled={busy} onclick={undo}
      >Undo last Letterboxd import</button
    >{/if}
  {#if note}<p role="status">{note}</p>{/if}
</details>
