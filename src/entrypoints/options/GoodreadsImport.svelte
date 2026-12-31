<script lang="ts">
import { onDestroy } from 'svelte';
import { changeJournal, readJournal } from '../../core/journal';
import {
  commitGoodreads,
  readGoodreadsFile,
  reviewGoodreads,
  undoGoodreads,
  type GoodreadsFile,
  type GoodreadsReview,
  type GoodreadsReceipt,
} from '../../core/goodreads-restore';

let { onrestored }: { onrestored: () => Promise<void> } = $props();
let incoming = $state.raw<GoodreadsFile>();
let preview = $state.raw<GoodreadsReview>();
let last = $state.raw<readonly GoodreadsReceipt[]>([]);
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
    const rows = await readGoodreadsFile(file);
    const review = reviewGoodreads(await readJournal(), rows);
    if (!disposed) {
      incoming = rows;
      preview = review;
    }
  } catch {
    if (!disposed) note = 'Could not review this Goodreads CSV. Nothing changed.';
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
    let added: GoodreadsReceipt[] = [];
    await changeJournal((data) => {
      const result = commitGoodreads(data, input, reviewed);
      added = result.added;
      return result.data;
    });
    if (!disposed) {
      last = added;
      note = added.length + ' books imported locally. Nothing sent.';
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
    !window.confirm('Undo the most recent Goodreads import?')
  )
    return;
  busy = true;
  try {
    await changeJournal((data) => undoGoodreads(data, receipt));
    if (!disposed) {
      last = [];
      note = 'Goodreads import undone.';
      await onrestored();
    }
  } catch {
    if (!disposed) note = 'An imported book changed or has dependent entries. Nothing removed.';
  } finally {
    if (!disposed) busy = false;
  }
}
</script>

<details class="card">
  <summary>Import Goodreads book CSV</summary>
  <p class="muted">
    Preview books with valid ISBNs. Existing editions and matching works are skipped. Read dates are
    notes, not timed sessions.
  </p>
  <label
    >Goodreads book CSV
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
    <p>{preview.add.length} new books · {preview.skipped} skipped</p>
    {#if preview.add.length}
      <details>
        <summary>Review books and shelves</summary>
        <ul>
          {#each preview.add as book (book.isbn)}
            <li>{book.title} · {book.isbn} · {book.status}</li>
          {/each}
        </ul>
      </details>
      <button class="primary" disabled={busy} onclick={apply}>Import reviewed books</button>
    {/if}
    <button
      class="ghost"
      onclick={() => {
        incoming = undefined;
        preview = undefined;
      }}>Discard Goodreads preview</button
    >
  {/if}
  {#if last.length}<button class="ghost" disabled={busy} onclick={undo}
      >Undo last Goodreads import</button
    >{/if}
  {#if note}<p role="status">{note}</p>{/if}
</details>
