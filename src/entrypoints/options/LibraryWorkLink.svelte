<script lang="ts">
import { onMount } from 'svelte';
import {
  changeJournal,
  compatibleWork,
  JOURNAL_KEY,
  readJournal,
  removeLibraryLink,
  restoreLibraryLink,
  saveLibraryLinkReversible,
  undoLibraryLinkSave,
  type Journal,
  type RemovedLibraryLink,
} from '../../core/journal';
import { onLocalChange } from '../../core/storage';
import type { MediaKind } from '../../types';

let { libraryKey, kind }: { libraryKey: string; kind: MediaKind } = $props();
let data = $state<Journal>({ version: 1, works: [], occurrences: [], edges: [] });
let workId = $state('');
let editionId = $state('');
let busy = $state(true);
let note = $state('');
let lastRemoved = $state<RemovedLibraryLink | null>(null);
let lastEdited = $state<RemovedLibraryLink | null>(null);
let disposed = false;
let revision = 0;
const compatible = $derived(data.works.filter((work) => compatibleWork(kind, work.category)));
const editions = $derived((data.editions ?? []).filter((edition) => edition.workId === workId));
const linked = $derived(data.libraryLinks?.find((row) => row.key === libraryKey));
async function refresh() {
  const version = ++revision;
  try {
    const value = await readJournal();
    if (disposed || version !== revision) return;
    data = value;
    const link = value.libraryLinks?.find((row) => row.key === libraryKey);
    workId = link?.workId ?? '';
    editionId = link?.editionId ?? '';
  } catch {
    if (!disposed && version === revision) note = 'Unable to load Journal identities.';
  }
}
onMount(() => {
  void refresh().finally(() => (busy = false));
  const off = onLocalChange(
    () => void refresh(),
    (key) => key === JOURNAL_KEY,
  );
  return () => {
    disposed = true;
    revision++;
    off();
  };
});
async function save(remove = false) {
  const key = libraryKey;
  const link = { key, kind, workId, ...(editionId ? { editionId } : {}) };
  if (!remove && !workId) return;
  busy = true;
  try {
    let removed: RemovedLibraryLink | undefined;
    let previous: RemovedLibraryLink | undefined;
    await changeJournal((value) => {
      if (!remove) {
        const result = saveLibraryLinkReversible(value, link);
        previous = result.previous;
        return result.data;
      }
      const result = removeLibraryLink(value, key);
      removed = result.removed;
      return result.data;
    });
    lastRemoved = removed ?? null;
    lastEdited = previous ?? null;
    await refresh();
    if (!disposed)
      note = remove
        ? 'Library link removed. Undo is available.'
        : previous
          ? 'Linked to Journal locally. Undo is available.'
          : 'Linked to Journal locally.';
  } catch {
    if (!disposed) note = 'Unable to change identity link. Check the work and edition.';
  } finally {
    busy = false;
  }
}
async function undoRemove() {
  const removed = lastRemoved;
  if (!removed || busy) return;
  busy = true;
  try {
    await changeJournal((value) => restoreLibraryLink(value, removed));
    lastRemoved = null;
    await refresh();
    if (!disposed) note = 'Library link restored.';
  } catch {
    if (!disposed) note = 'Unable to restore identity link.';
  } finally {
    busy = false;
  }
}
async function undoEdit() {
  const previous = lastEdited;
  if (!previous || busy) return;
  busy = true;
  try {
    await changeJournal((value) => undoLibraryLinkSave(value, previous));
    lastEdited = null;
    await refresh();
    if (!disposed) note = 'Library link edit undone.';
  } catch {
    if (!disposed) note = 'Unable to undo identity link edit.';
  } finally {
    busy = false;
  }
}
</script>

<details class="card">
  <summary>Link to a canonical Journal work</summary>
  <p class="muted">
    Explicitly connect this captured identity to a work you created in Journal. Multiple Library
    identities may refer to the same work; history, ratings, provider IDs and delivery receipts
    remain separate. No automatic title matching or provider updates.
  </p>
  {#if linked}<p>
      Linked work: {data.works.find((work) => work.id === linked.workId)?.title ?? 'Unavailable'} · {data.libraryLinks?.filter(
        (row) => row.workId === linked.workId,
      ).length ?? 0} linked Library identities
    </p>{/if}
  {#if compatible.length}
    <label class="field"
      >Journal work <select bind:value={workId} disabled={busy} onchange={() => (editionId = '')}
        ><option value="">Choose work</option>{#each compatible as work (work.id)}<option
            value={work.id}>{work.title} · {work.creator}</option
          >{/each}</select
      ></label
    >
    {#if editions.length}<label class="field"
        >Specific edition (optional) <select bind:value={editionId} disabled={busy}
          ><option value="">Unspecified edition</option
          >{#each editions as edition (edition.id)}<option value={edition.id}
              >{edition.label} · {edition.format}</option
            >{/each}</select
        ></label
      >{/if}
    <button disabled={busy || !workId} onclick={() => save()}>Save Journal link</button>
  {:else}<p>Create a compatible film, series or book work in Journal first.</p>{/if}
  {#if linked}<button disabled={busy} onclick={() => save(true)}>Unlink from Journal</button>{/if}
  {#if lastRemoved}
    <button class="ghost" disabled={busy} onclick={() => void undoRemove()}>Undo unlink</button>
  {/if}
  {#if lastEdited}
    <button class="ghost" disabled={busy} onclick={() => void undoEdit()}>Undo link change</button>
  {/if}
  {#if note}<p role="status">{note}</p>{/if}
</details>

<style>
p {
  overflow-wrap: anywhere;
}
</style>
