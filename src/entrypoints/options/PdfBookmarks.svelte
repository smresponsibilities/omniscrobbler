<script lang="ts">
import { onMount } from 'svelte';
import {
  PDF_BOOKMARK_KEY,
  listPdfBookmarks,
  changePdfBookmark,
  deletePdfBookmark,
  type PdfBookmark,
} from '../../core/pdf-bookmarks';
import { onLocalChange } from '../../core/storage';

let rows = $state<PdfBookmark[]>([]);
let selected = $state('');
let title = $state('');
let edition = $state('');
let page = $state<number | undefined>(1);
let pages = $state<number | undefined>(1);
let busy = $state(true);
let note = $state('');
let disposed = false;

async function refresh() {
  try {
    const result = await listPdfBookmarks();
    if (!disposed) rows = result;
  } catch {
    if (!disposed) note = 'Unable to load PDF bookmarks.';
  }
}

onMount(() => {
  void refresh().finally(() => (busy = false));
  const off = onLocalChange(
    () => void refresh(),
    (key) => key === PDF_BOOKMARK_KEY,
  );
  return () => {
    disposed = true;
    off();
  };
});

function reset() {
  selected = '';
  title = '';
  edition = '';
  page = 1;
  pages = 1;
}

function edit(row: PdfBookmark) {
  selected = row.id;
  title = row.title;
  edition = row.edition;
  page = row.page;
  pages = row.pages;
}

async function save(event: SubmitEvent) {
  event.preventDefault();
  if (busy || page === undefined || pages === undefined) return;
  busy = true;
  try {
    await changePdfBookmark({ title, edition, page, pages }, selected || undefined);
    reset();
    await refresh();
    note = 'Manual page bookmark saved.';
  } catch {
    note = 'Unable to save bookmark. Check the title and page range.';
  } finally {
    busy = false;
  }
}

async function remove(id: string) {
  if (!window.confirm('Remove this manual PDF bookmark?')) return;
  busy = true;
  try {
    await deletePdfBookmark(id);
    if (selected === id) reset();
    await refresh();
    note = 'Bookmark removed.';
  } catch {
    note = 'Unable to remove bookmark.';
  } finally {
    busy = false;
  }
}
</script>

<details class="card">
  <summary>PDF page bookmarks · manual</summary>
  <p class="muted">
    Record the page to return to in a PDF. No document upload, file path, URL, document text or
    viewer permission is required. Page number is self-reported, not reading evidence or completion.
  </p>
  <form class="stack" onsubmit={save}>
    <label class="field"
      >PDF title <input required maxlength="200" bind:value={title} disabled={busy} /></label
    >
    <label class="field"
      >Edition / version <input maxlength="200" bind:value={edition} disabled={busy} /></label
    >
    <label class="field"
      >Current page <input
        type="number"
        min="1"
        max="100000"
        required
        bind:value={page}
        disabled={busy}
      /></label
    >
    <label class="field"
      >Total pages <input
        type="number"
        min="1"
        max="100000"
        required
        bind:value={pages}
        disabled={busy}
      /></label
    >
    <div class="split">
      <button class="primary" type="submit" disabled={busy}>Save page bookmark</button><button
        type="button"
        onclick={reset}
        disabled={busy}>New bookmark</button
      >
    </div>
  </form>
  {#if note}<p role="status">{note}</p>{/if}
  {#each rows as row (row.id)}
    <div class="stack">
      <strong>{row.title}</strong>
      <p>{row.edition || 'Edition unspecified'} · Page {row.page} / {row.pages}</p>
      <div class="split">
        <button disabled={busy} onclick={() => edit(row)}>Edit page</button><button
          class="danger"
          disabled={busy}
          onclick={() => remove(row.id)}>Remove bookmark</button
        >
      </div>
    </div>
  {/each}
</details>

<style>
p,
strong {
  overflow-wrap: anywhere;
}
</style>
