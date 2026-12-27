<script lang="ts">
import { previewJournalRestore, restoreJournal } from '../../core/journal-restore';
import type { Snippet } from 'svelte';
import { JOURNAL_ARCHIVE_LIMIT_BYTES, type Journal } from '../../core/journal';
let { onrestored, children }: { onrestored: () => Promise<void>; children?: Snippet } = $props();
let raw = '';
let preview = $state<Journal | null>(null);
let busy = $state(false);
let note = $state('');
let revision = 0;
async function choose(file?: File) {
  const current = ++revision;
  raw = '';
  preview = null;
  note = '';
  if (!file) return;
  busy = true;
  try {
    if (file.size > JOURNAL_ARCHIVE_LIMIT_BYTES) throw new Error('Journal file exceeds 2 MiB.');
    const text = await file.text();
    const data = await previewJournalRestore(text);
    if (current !== revision) return;
    raw = text;
    preview = data;
  } catch (error) {
    if (current === revision) note = error instanceof Error ? error.message : 'Unable to preview.';
  } finally {
    if (current === revision) busy = false;
  }
}
async function restore() {
  if (
    !preview ||
    busy ||
    !window.confirm('Restore these local journal records into the empty journal?')
  )
    return;
  busy = true;
  try {
    await restoreJournal(raw);
    preview = null;
    raw = '';
    await onrestored();
    note = 'Local journal restored. No provider delivery.';
  } catch (error) {
    note = error instanceof Error ? error.message : 'Restore failed.';
    preview = null;
    raw = '';
  } finally {
    busy = false;
  }
}
</script>

<details class="card">
  <summary>Import or restore journal data</summary>
  <p class="muted">
    Restore an OmniScrobbler Journal JSON export only into an empty journal. Preview counts before
    restoring. Omitted private notes and activity cannot be recovered from a selective export. JSONL
    and merging existing journals are not supported. Captured history and delivery receipts are
    untouched.
  </p>
  <label class="field"
    >Journal JSON file <input
      type="file"
      accept=".json,application/json"
      disabled={busy}
      onchange={(event) => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        void choose(file);
      }}
    /></label
  >
  {#if preview}
    <p>
      {preview.works.length} works · {preview.editions?.length ?? 0} editions · {preview.occurrences
        .length} sessions · {preview.edges.length} relationships · {preview.readingBookmarks
        ?.length ?? 0} bookmarks · {preview.libraryLinks?.length ?? 0} identity links · {preview
        .listenedChapters?.length ?? 0} listened chapters · {preview.works.filter((work) =>
        work.note.trim(),
      ).length} private notes
    </p>
    <button class="primary" disabled={busy} onclick={restore}>Restore previewed journal</button>
  {/if}
  {#if note}<p role="status">{note}</p>{/if}
  {@render children?.()}
</details>
