<script lang="ts">
import { onMount } from 'svelte';
import {
  changeJournal,
  changeReviewedLibraryLink,
  compatibleWork,
  JOURNAL_KEY,
  LibraryLinkChanged,
  libraryLinkReviewMatches,
  libraryTargetMatches,
  readJournal,
  reviewLibraryLink,
  reviewLibraryTarget,
  undoReviewedLibraryLink,
  type Journal,
  type LibraryLinkUndo,
  type ReviewedLibraryLink,
  type ReviewedLibraryTarget,
} from '../../core/journal';
import { onLocalChange } from '../../core/storage';
import type { MediaKind } from '../../types';

let { libraryKey, kind }: { libraryKey: string; kind: MediaKind } = $props();
let data = $state.raw<Journal>({ version: 1, works: [], occurrences: [], edges: [] });
let reviewed = $state.raw<ReviewedLibraryLink | null>(null);
let target = $state.raw<ReviewedLibraryTarget | null>(null);
let workId = $state('');
let editionId = $state('');
let dirty = $state(false);
let busy = $state(true);
let note = $state('');
let undo = $state.raw<LibraryLinkUndo | null>(null);
let disposed = false;
let revision = 0;
const compatible = $derived(data.works.filter((work) => compatibleWork(kind, work.category)));
const editions = $derived((data.editions ?? []).filter((edition) => edition.workId === workId));
const linked = $derived(data.libraryLinks?.find((row) => row.key === libraryKey));
const linkedEdition = $derived(data.editions?.find((row) => row.id === linked?.editionId));
const mappingChanged = $derived(reviewed !== null && !libraryLinkReviewMatches(data, reviewed));
const targetChanged = $derived(!!workId && (!target || !libraryTargetMatches(data, target)));
const unavailableWork = $derived(!!workId && !compatible.some((work) => work.id === workId));
const unavailableEdition = $derived(
  !!editionId && !editions.some((edition) => edition.id === editionId),
);
const needsReview = $derived(mappingChanged || targetChanged);

function loadReview(value: Journal) {
  reviewed = reviewLibraryLink(value, libraryKey);
  target = reviewed.current;
  workId = target?.link.workId ?? '';
  editionId = target?.link.editionId ?? '';
}

async function refresh() {
  const version = ++revision;
  try {
    const value = await readJournal();
    if (disposed || version !== revision) return;
    data = value;
    if (!dirty) loadReview(value);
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

function selectedTarget(): ReviewedLibraryTarget | undefined {
  return reviewLibraryTarget(data, {
    key: libraryKey,
    kind,
    workId,
    ...(editionId ? { editionId } : {}),
  });
}

function choose() {
  dirty = true;
  target = selectedTarget() ?? null;
  note = '';
}

function reviewChanges() {
  const next = selectedTarget();
  if (workId && !next) return;
  reviewed = reviewLibraryLink(data, libraryKey);
  target = next ?? null;
  note = 'Current link and selection reviewed. Nothing was saved.';
}

async function save(remove = false) {
  const atGesture = reviewed;
  const desired = remove ? null : target;
  if (busy || !atGesture || needsReview || (remove ? !atGesture.current : !desired)) return;
  dirty = true; // A pending gesture must not silently re-review its precondition.
  busy = true;
  try {
    let change: LibraryLinkUndo | undefined;
    await changeJournal((value) => {
      const result = changeReviewedLibraryLink(value, atGesture, desired);
      change = result.undo;
      return result.data;
    });
    undo = change ?? null;
    dirty = false;
    await refresh();
    if (!disposed)
      note = remove
        ? 'Library link removed. Undo is available.'
        : change
          ? 'Linked to Journal locally. Undo is available.'
          : 'Linked to Journal locally.';
  } catch (error) {
    // Keep the gesture's review and selections while refreshing a failed transaction.
    dirty = true;
    await refresh();
    if (!disposed)
      note =
        error instanceof LibraryLinkChanged
          ? 'Nothing changed. Review the current link and target, then try again.'
          : 'Unable to change identity link. Check the work and edition.';
  } finally {
    busy = false;
  }
}

async function undoChange() {
  const atGesture = undo;
  if (!atGesture || busy) return;
  busy = true;
  try {
    await changeJournal((value) => undoReviewedLibraryLink(value, atGesture));
    undo = null;
    await refresh();
    if (!disposed)
      note = atGesture.expected.current ? 'Library link edit undone.' : 'Library link restored.';
  } catch (error) {
    await refresh();
    if (!disposed)
      note =
        error instanceof LibraryLinkChanged
          ? 'Undo did not change anything. The saved link or its original target changed.'
          : 'Unable to undo identity link change.';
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
    </p>
    <p>
      Linked edition: {linkedEdition
        ? `${linkedEdition.label} · ${linkedEdition.format}${linkedEdition.isbn ? ' · ISBN ' + linkedEdition.isbn : ''}`
        : 'Unspecified'}
    </p>
  {/if}
  {#if compatible.length || workId}
    <label class="field">
      Journal work
      <select
        bind:value={workId}
        disabled={busy}
        onchange={(event) => {
          workId = event.currentTarget.value;
          editionId = '';
          choose();
        }}
      >
        <option value="">Choose work</option>
        {#if unavailableWork}<option value={workId}>Unavailable selected work</option>{/if}
        {#each compatible as work (work.id)}
          <option value={work.id}
            >{work.title} · {work.creator}{work.edition ? ' · ' + work.edition : ''}</option
          >
        {/each}
      </select>
    </label>
    {#if editions.length || editionId}
      <label class="field">
        Specific edition (optional)
        <select
          bind:value={editionId}
          disabled={busy}
          onchange={(event) => {
            editionId = event.currentTarget.value;
            choose();
          }}
        >
          <option value="">Unspecified edition</option>
          {#if unavailableEdition}<option value={editionId}>Unavailable selected edition</option
            >{/if}
          {#each editions as edition (edition.id)}
            <option value={edition.id}
              >{edition.label} · {edition.format}{edition.isbn
                ? ' · ISBN ' + edition.isbn
                : ''}</option
            >
          {/each}
        </select>
      </label>
    {/if}
    <button disabled={busy || !target || needsReview} onclick={() => save()}
      >Save Journal link</button
    >
  {:else}<p>Create a compatible film, series or book work in Journal first.</p>{/if}
  {#if needsReview}
    <p role="status">
      {unavailableWork || unavailableEdition
        ? 'The selected work or edition is no longer available. Choose a replacement explicitly.'
        : 'The saved link or selected target changed. Review the displayed link and selection before saving.'}
    </p>
    {#if !unavailableWork && !unavailableEdition}
      <button class="ghost" disabled={busy} onclick={reviewChanges}>Review link changes</button>
    {/if}
  {/if}
  {#if linked}
    <button disabled={busy || needsReview} onclick={() => save(true)}>Unlink from Journal</button>
  {/if}
  {#if undo}
    <button class="ghost" disabled={busy} onclick={undoChange}>
      {undo.expected.current ? 'Undo link change' : 'Undo unlink'}
    </button>
  {/if}
  {#if note}<p role="status">{note}</p>{/if}
</details>

<style>
p {
  overflow-wrap: anywhere;
}
</style>
