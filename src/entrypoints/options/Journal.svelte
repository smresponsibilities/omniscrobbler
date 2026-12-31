<script lang="ts">
import { onMount } from 'svelte';
import { journalSessionTotals } from '../../core/journal-local-analytics';
import { mediaPaths, summarizeMediaPaths } from '../../core/journal-media-graph';
import MusicImport from './MusicImport.svelte';
import GameImport from './GameImport.svelte';
import GameSessions from './GameSessions.svelte';
import NativeMediaImport from './NativeMediaImport.svelte';
import MusicCapture from './MusicCapture.svelte';
import LongformActivity from './LongformActivity.svelte';
import PdfBookmarks from './PdfBookmarks.svelte';
import PdfObservations from './PdfObservations.svelte';
import WorkResume from './WorkResume.svelte';
import JournalRestore from './JournalRestore.svelte';
import TrackerImport from './TrackerImport.svelte';
import LetterboxdImport from './LetterboxdImport.svelte';
import GoodreadsImport from './GoodreadsImport.svelte';
import ImportWizard from './ImportWizard.svelte';
import {
  addWorkReversible,
  undoWorkAdd,
  editWorkReversible,
  undoWorkEdit,
  journalWorkDetails,
  rebaseWorkDetails,
  WorkEditReviewChanged,
  undoWorkStatus,
  setWorkStatusReversible,
  type Work,
  type WorkDetails,
  type WorkDetailEdit,
  type WorkStatusEdit,
  addReviewedSingleOccurrence,
  reviewSingleOccurrence,
  SessionTargetChanged,
  type ReviewedSessionTarget,
  undoOccurrenceAdd,
  reviewBulkOccurrenceText,
  commitReviewedBulkOccurrences,
  type ReviewedBulkOccurrences,
  undoBulkOccurrences,
  removeOccurrence,
  restoreOccurrence,
  sessionSnapshot,
  type ManualOccurrence,
  type RemovedOccurrence,
  reviewWorkRemoval,
  removeReviewedWork,
  restoreWork,
  type RemovedWork,
  unlinkReviewedRelationship,
  restoreReviewedRelationship,
  relationshipSnapshot,
  type Edge,
  type ReviewedEdgeRemoval,
  saveEditionReversible,
  undoEditionSave,
  editionSnapshot,
  type EditionEdit,
  removeEditionReversible,
  restoreEdition,
  type RemovedEdition,
  EDITION_FORMATS,
  type WorkEdition,
  reviewRelationship,
  linkReviewedRelationship,
  RelationshipTargetChanged,
  type ReviewedRelationship,
  undoLinkWorks,
  journalJson,
  journalJsonl,
  readJournal,
  changeJournal,
  CATEGORIES,
  RELATIONS,
  type Journal,
  type Category,
  type Relation,
  type WorkStatus,
} from '../../core/journal';
import { addCatalogAudiobook, searchConnectedBooks } from '../../core/audiobook-progress';
import type { ResolvedMedia } from '../../types';
let data = $state<Journal>({ version: 1, works: [], occurrences: [], edges: [] });
let selected = $state('');
const localTotals = $derived(journalSessionTotals(data));
let mediaGraphExpanded = $state(false);
const crossMedia = $derived(mediaGraphExpanded ? mediaPaths(data, selected) : []);
const crossMediaSummary = $derived(summarizeMediaPaths(crossMedia));
let title = $state('');
let editing = $state('');
let workEditConflict = $state(false);
let editBaseline = $state<WorkDetails | null>(null);
let category = $state<Category>('music');
let creator = $state('');
let edition = $state('');
let note = $state('');
let status = $state<WorkStatus>('planned');
let date = $state(new Date().toISOString().slice(0, 10));
let minutes = $state<number | undefined>(0);
let completed = $state(false);
let sessionEdition = $state('');
let sessionConflict = $state.raw<ReviewedSessionTarget | null>(null);
let bulkText = $state('');
let bulkEdition = $state('');
let bulkPreview = $state.raw<ReviewedBulkOccurrences | null>(null);
let bulkNeedsReview = $state(false);
const matchingBulkPreview = $derived(
  bulkPreview?.text === bulkText &&
    bulkPreview.work.id === selected &&
    (bulkPreview.edition?.id ?? '') === bulkEdition
    ? bulkPreview
    : null,
);
let lastRemoved = $state.raw<RemovedOccurrence | null>(null);
let lastAddedSession = $state<string | null>(null);
let lastRemovedWork = $state.raw<RemovedWork | null>(null);
let lastAddedWork = $state<Work | null>(null);
let lastRemovedEdge = $state.raw<ReviewedEdgeRemoval | null>(null);
let lastAddedEdge = $state<string | null>(null);
let lastRemovedEdition = $state.raw<RemovedEdition | null>(null);
let lastBulkAdded = $state<string[]>([]);
let lastWorkEdit = $state<{ id: string; edit: WorkDetailEdit } | null>(null);
let lastEditedEdition = $state.raw<EditionEdit | null>(null);
let lastStatusChange = $state<{ id: string; edit: WorkStatusEdit } | null>(null);
let editionLabel = $state('');
let editionIsbn = $state('');
let editionFormat = $state<WorkEdition['format']>('print');
let viewedEdition = $state.raw<WorkEdition | null>(null);
let editionConflict = $state(false);
let target = $state('');
let relation = $state<Relation>('related-to');
let linkConflict = $state.raw<ReviewedRelationship | null>(null);
let includeNotes = $state(false);
let includeActivity = $state(false);
let query = $state('');
let catalogQuery = $state('');
let catalogResults = $state<ResolvedMedia[]>([]);
let catalogSearching = $state(false);
let error = $state('');
let notice = $state('');
let busy = $state(true);
const work = $derived(data.works.find((item) => item.id === selected));
const workEditions = $derived((data.editions ?? []).filter((item) => item.workId === selected));
const currentEditingWork = $derived(data.works.find((row) => row.id === editing));
const relatedWork = $derived(data.works.find((row) => row.id === target && row.id !== selected));
const sessionTargetEdition = $derived(workEditions.find((item) => item.id === sessionEdition));
const currentEdition = $derived(workEditions.find((edition) => edition.id === viewedEdition?.id));
function resetEdition() {
  viewedEdition = null;
  editionConflict = false;
  editionLabel = '';
  editionIsbn = '';
  editionFormat = 'print';
}
function editEdition(row: WorkEdition) {
  viewedEdition = editionSnapshot(row);
  editionConflict = false;
  editionLabel = row.label;
  editionIsbn = row.isbn ?? '';
  editionFormat = row.format;
}
function reviewLatestEdition() {
  if (!currentEdition || busy) return;
  viewedEdition = editionSnapshot(currentEdition);
  editionConflict = false;
  error = '';
}
async function submitEdition(event: SubmitEvent) {
  event.preventDefault();
  if (busy || editionConflict) return;
  const fields = {
    workId: selected,
    label: editionLabel,
    isbn: editionIsbn,
    format: editionFormat,
  };
  const shown = viewedEdition;
  let edit: EditionEdit | undefined;
  const saved = await run((value) => {
    const result = saveEditionReversible(value, fields, shown ?? undefined);
    edit = result.edit;
    return result.data;
  }, 'Edition saved locally.');
  if (saved) {
    if (edit) {
      lastEditedEdition = edit;
      viewedEdition = editionSnapshot(edit.written);
    }
    return;
  }
  if (shown && error.startsWith('This edition changed elsewhere.')) {
    editionConflict = true;
    await refresh();
  }
}
async function undoEditionEdit() {
  const edit = lastEditedEdition;
  if (!edit || busy) return;
  if (await run((value) => undoEditionSave(value, edit), 'Edition restored.')) {
    lastEditedEdition = null;
    if (viewedEdition?.id === edit.previous.id) {
      viewedEdition = editionSnapshot(edit.previous);
      editionConflict = false;
    }
  } else {
    if (error.startsWith('This edition changed after your edit.')) lastEditedEdition = null;
    await refresh();
  }
}
const visible = $derived(
  data.works.filter((item) => item.title.toLowerCase().includes(query.trim().toLowerCase())),
);

async function refresh() {
  try {
    data = await readJournal();
    if (!data.works.some((item) => item.id === selected)) {
      selected = data.works[0]?.id ?? '';
      resetSelectedSessionTargets();
    }
  } catch {
    error = 'Unable to read journal.';
  } finally {
    busy = false;
  }
}
onMount(() => {
  void refresh();
});
async function run(edit: (value: Journal) => Journal, message: string) {
  busy = true;
  error = '';
  notice = '';
  try {
    await changeJournal(edit);
    await refresh();
    notice = message;
    return true;
  } catch (cause) {
    error = cause instanceof Error ? cause.message : 'Unable to save.';
    return false;
  } finally {
    busy = false;
  }
}
function resetWorkForm() {
  editing = '';
  editBaseline = null;
  workEditConflict = false;
  title = '';
  creator = '';
  edition = '';
  note = '';
}
function reviewCurrentWorkDetails() {
  if (busy || !workEditConflict || !editBaseline || !currentEditingWork) return;
  const current = journalWorkDetails(currentEditingWork);
  const draft = rebaseWorkDetails({ title, creator, edition, note }, editBaseline, current);
  ({ title, creator, edition, note } = draft);
  editBaseline = current;
  workEditConflict = false;
  error = '';
}
function keepWorkAsNewDraft() {
  if (busy || !workEditConflict || currentEditingWork) return;
  editing = '';
  editBaseline = null;
  workEditConflict = false;
  error = '';
}
async function create(event: SubmitEvent) {
  event.preventDefault();
  if (busy || workEditConflict) return;
  const fields = { title, creator, edition, note };
  if (editing && editBaseline) {
    const id = editing;
    const viewed = journalWorkDetails(editBaseline);
    let edit: WorkDetailEdit | undefined;
    let needsReview = false;
    const saved = await run((value) => {
      try {
        const result = editWorkReversible(value, id, fields, viewed);
        edit = result.edit;
        return result.data;
      } catch (cause) {
        needsReview = cause instanceof WorkEditReviewChanged;
        throw cause;
      }
    }, 'Work metadata updated.');
    if (!saved) {
      workEditConflict = needsReview;
      await refresh();
      return;
    }
    if (edit) lastWorkEdit = { id, edit };
    resetWorkForm();
    return;
  }
  if (editing) return;
  const submitted = { ...fields, category, status };
  let added: Work | undefined;
  const saved = await run((value) => {
    const result = addWorkReversible(value, submitted);
    added = result.added;
    return result.data;
  }, 'Work saved locally.');
  if (saved) lastAddedWork = added ?? null;
}
async function undoAddWork() {
  if (!lastAddedWork) return;
  const added = { ...lastAddedWork };
  if (await run((value) => undoWorkAdd(value, added), 'Work add undone.')) lastAddedWork = null;
  else await refresh();
}
async function changeStatus(id: string, status: WorkStatus, viewed: WorkStatus) {
  let edit: WorkStatusEdit | undefined;
  const saved = await run((value) => {
    const result = setWorkStatusReversible(value, id, status, viewed);
    edit = result.edit;
    return result.data;
  }, 'Status saved.');
  if (saved && edit) lastStatusChange = { id, edit };
  if (!saved) await refresh();
}
async function undoStatus() {
  const change = lastStatusChange;
  if (!change) return;
  if (await run((value) => undoWorkStatus(value, change.id, change.edit), 'Status restored.'))
    lastStatusChange = null;
  else await refresh();
}
async function undoEdit() {
  const change = lastWorkEdit;
  if (!change) return;
  if (await run((value) => undoWorkEdit(value, change.id, change.edit), 'Work metadata restored.'))
    lastWorkEdit = null;
  else await refresh();
}

function acceptSessionTarget() {
  if (busy || !work || (sessionEdition && !sessionTargetEdition)) return;
  sessionConflict = null;
  error = '';
}

async function addSession(event: SubmitEvent) {
  event.preventDefault();
  if (busy || sessionConflict || minutes === undefined) return;
  let review: ReturnType<typeof reviewSingleOccurrence>;
  try {
    review = reviewSingleOccurrence(data, {
      workId: selected,
      date,
      minutes,
      completed,
      ...(sessionEdition ? { editionId: sessionEdition } : {}),
    });
  } catch (cause) {
    error = cause instanceof Error ? cause.message : 'Unable to review this session.';
    return;
  }
  let added: string | undefined;
  let targetChanged = false;
  const saved = await run((value) => {
    try {
      const result = addReviewedSingleOccurrence(value, review);
      added = result.added;
      return result.data;
    } catch (cause) {
      targetChanged = cause instanceof SessionTargetChanged;
      throw cause;
    }
  }, 'Self-reported session added.');
  if (saved && added) lastAddedSession = added;
  if (!saved && targetChanged) {
    sessionConflict = review;
    await refresh();
    if (sessionEdition && !sessionTargetEdition) sessionEdition = '';
  }
}
async function undoAddSession() {
  if (!lastAddedSession) return;
  const id = lastAddedSession;
  await run((value) => undoOccurrenceAdd(value, id), 'Session add undone.');
  lastAddedSession = null;
}
function invalidateBulkPreview() {
  if (bulkPreview) bulkNeedsReview = true;
  bulkPreview = null;
}
function resetSelectedSessionTargets() {
  sessionEdition = '';
  bulkEdition = '';
  invalidateBulkPreview();
}
function previewBulk() {
  if (busy || !selected) return;
  try {
    bulkPreview = reviewBulkOccurrenceText(data, selected, bulkEdition, bulkText);
    bulkNeedsReview = false;
    error = '';
  } catch (cause) {
    invalidateBulkPreview();
    error = cause instanceof Error ? cause.message : 'Unable to preview sessions.';
  }
}
async function commitBulk() {
  const review = matchingBulkPreview;
  if (busy || !review || review.invalid.length || !review.valid.length) return;
  let added: string[] = [];
  const saved = await run((value) => {
    if (matchingBulkPreview !== review)
      throw new Error('The reviewed draft changed. Preview again before committing.');
    const result = commitReviewedBulkOccurrences(value, review);
    added = result.added;
    return result.data;
  }, review.valid.length + ' session(s) added.');
  if (!saved) {
    invalidateBulkPreview();
    await refresh();
    if (bulkEdition && !workEditions.some((row) => row.id === bulkEdition)) bulkEdition = '';
    return;
  }
  lastBulkAdded = added;
  if (matchingBulkPreview === review) {
    bulkText = '';
    bulkPreview = null;
    bulkNeedsReview = false;
  }
}
async function undoBulk() {
  if (!lastBulkAdded.length) return;
  const ids = lastBulkAdded;
  await run((value) => undoBulkOccurrences(value, ids), 'Bulk sessions removed.');
  lastBulkAdded = [];
}

async function removeSession(row: ManualOccurrence) {
  if (busy) return;
  const shown = sessionSnapshot(row);
  let removed: RemovedOccurrence | undefined;
  const saved = await run((value) => {
    const result = removeOccurrence(value, shown.id, shown);
    removed = result.removed;
    return result.data;
  }, 'Session removed. Undo is available.');
  if (saved && removed) lastRemoved = removed;
  else if (!saved) await refresh();
}
async function undoRemoveSession() {
  const removed = lastRemoved;
  if (!removed || busy) return;
  if (await run((value) => restoreOccurrence(value, removed), 'Session restored.'))
    lastRemoved = null;
  else await refresh();
}

async function removeWorkAction() {
  if (busy || !selected) return;
  const review = reviewWorkRemoval(data, selected);
  if (
    !window.confirm(
      'Delete this work, its editions, bookmarks, listened chapters, identity links, sessions and all its relationships? Ordinary capture history stays unchanged.',
    )
  )
    return;
  let removed: RemovedWork | undefined;
  const saved = await run((value) => {
    const result = removeReviewedWork(value, review);
    removed = result.removed;
    return result.data;
  }, 'Work deleted. Undo is available.');
  if (saved && removed) lastRemovedWork = removed;
  if (!saved) await refresh();
}
async function undoRemoveWork() {
  if (!lastRemovedWork) return;
  const removed = lastRemovedWork;
  if (await run((value) => restoreWork(value, removed), 'Work restored.')) {
    if (selected !== removed.work.id) resetSelectedSessionTargets();
    selected = removed.work.id;
    lastRemovedWork = null;
  }
}

function acceptRelationshipTargets() {
  if (busy || !work || !relatedWork) return;
  linkConflict = null;
  error = '';
}

async function linkRelationship() {
  if (busy || linkConflict || !selected || !target || target === selected) return;
  let review: ReviewedRelationship;
  try {
    review = reviewRelationship(data, selected, target, relation);
  } catch (cause) {
    error = cause instanceof Error ? cause.message : 'Unable to review the relationship.';
    return;
  }
  let added: string | undefined;
  let targetChanged = false;
  const saved = await run((value) => {
    try {
      const result = linkReviewedRelationship(value, review);
      added = result.added;
      return result.data;
    } catch (cause) {
      targetChanged = cause instanceof RelationshipTargetChanged;
      throw cause;
    }
  }, 'Relationship saved.');
  if (saved && added) lastAddedEdge = added;
  if (!saved && targetChanged) {
    linkConflict = review;
    await refresh();
    if (!relatedWork) target = '';
  }
}
async function undoLinkRelationship() {
  if (!lastAddedEdge) return;
  const id = lastAddedEdge;
  await run((value) => undoLinkWorks(value, id), 'Relationship add undone.');
  lastAddedEdge = null;
}
async function unlinkRelationship(row: Edge) {
  if (busy) return;
  const shown = relationshipSnapshot(row);
  const endpoints = reviewRelationship(data, shown.from, shown.to, shown.relation);
  let removed: ReviewedEdgeRemoval | undefined;
  const saved = await run((value) => {
    const result = unlinkReviewedRelationship(value, shown, endpoints);
    removed = result.removed;
    return result.data;
  }, 'Relationship removed. Undo is available.');
  if (saved && removed) {
    lastRemovedEdge = removed;
    lastAddedEdge = null;
  } else if (!saved) await refresh();
}
async function undoUnlinkRelationship() {
  const removed = lastRemovedEdge;
  if (!removed || busy) return;
  if (await run((value) => restoreReviewedRelationship(value, removed), 'Relationship restored.'))
    lastRemovedEdge = null;
  else await refresh();
}

async function removeEditionAction(row: WorkEdition) {
  if (busy) return;
  const shown = editionSnapshot(row);
  let removed: RemovedEdition | undefined;
  const saved = await run((value) => {
    const result = removeEditionReversible(value, shown.id, shown);
    removed = result.removed;
    return result.data;
  }, 'Edition removed. Undo is available.');
  if (saved && removed) lastRemovedEdition = removed;
  else if (!saved) await refresh();
}
async function undoRemoveEdition() {
  const removed = lastRemovedEdition;
  if (!removed || busy) return;
  if (await run((value) => restoreEdition(value, removed), 'Edition restored.'))
    lastRemovedEdition = null;
  else await refresh();
}

async function searchCatalog() {
  if (busy || catalogSearching) return;
  catalogSearching = true;
  error = '';
  notice = '';
  catalogResults = [];
  try {
    const rows = await searchConnectedBooks(catalogQuery);
    catalogResults = rows;
    notice = rows.length
      ? rows.length + ' book(s) found in connected catalogs.'
      : 'No connected catalog books found.';
  } catch {
    error = 'Unable to search connected book catalogs.';
  } finally {
    catalogSearching = false;
  }
}
async function addCatalog(row: ResolvedMedia) {
  if (busy) return;
  const before = new Set(data.works.map((item) => item.id));
  busy = true;
  error = '';
  notice = '';
  try {
    await changeJournal((value) => addCatalogAudiobook(value, row));
    await refresh();
    const added = data.works.find((item) => !before.has(item.id));
    if (added) {
      resetSelectedSessionTargets();
      selected = added.id;
    }
    catalogQuery = '';
    catalogResults = [];
    notice = 'Audiobook added from catalog.';
  } catch (cause) {
    error = cause instanceof Error ? cause.message : 'Unable to add catalog audiobook.';
  } finally {
    busy = false;
  }
}
function download(format: 'json' | 'jsonl') {
  const text =
    format === 'json'
      ? journalJson(data, includeActivity, includeNotes)
      : journalJsonl(data, includeActivity, includeNotes);
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'omniscrobbler-journal.' + format;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
</script>

<section class="card stack">
  <h2>Private journal · manual pilot</h2>
  <p class="muted">
    Log music, games, books and other works yourself. Entries have stable local identities, optional
    edition information and user-authored relationships. No automatic OS capture, provider delivery
    or verified listening claims.
  </p>
  <form class="stack" onsubmit={create}>
    <label class="field"
      >Title <input
        type="text"
        required
        maxlength="200"
        bind:value={title}
        disabled={busy}
      /></label
    >
    <label class="field"
      >Category <select aria-label="Category" bind:value={category} disabled={busy || !!editing}
        >{#each CATEGORIES as item (item)}<option value={item}>{item}</option>{/each}</select
      ></label
    >
    <label class="field"
      >Creator / artist <input
        type="text"
        maxlength="200"
        bind:value={creator}
        disabled={busy}
      /></label
    >
    <label class="field"
      >Edition / release / platform <input
        type="text"
        maxlength="200"
        bind:value={edition}
        disabled={busy}
      /></label
    >
    <label class="field"
      >Status <select bind:value={status} disabled={busy || !!editing}
        ><option value="planned">Planned</option><option value="wishlist">Wishlist</option><option
          value="active">In progress</option
        ><option value="finished">Finished (self-reported)</option></select
      ></label
    >
    <label class="field"
      >Private note <textarea maxlength="2000" bind:value={note} disabled={busy}></textarea></label
    >
    {#if category === 'book' && !editing}
      <div class="stack">
        <label class="field"
          >Search connected book catalogs <input
            type="search"
            maxlength="200"
            bind:value={catalogQuery}
            disabled={busy || catalogSearching}
          /></label
        >
        <button
          type="button"
          disabled={busy || catalogSearching || !catalogQuery.trim()}
          onclick={() => void searchCatalog()}>Search books</button
        >
        {#each catalogResults as row, index (index)}
          <div class="split">
            <span>{row.title}{row.year ? ' · ' + row.year : ''}</span>
            <button type="button" disabled={busy} onclick={() => void addCatalog(row)}
              >Add as audiobook</button
            >
          </div>
        {/each}
      </div>
    {/if}
    {#if workEditConflict}
      {#if currentEditingWork}
        <p role="status">
          A newer work was saved. Your draft is still here. Review the current work ({currentEditingWork.title})
          before saving. Untouched fields will use the newer values.
        </p>
        <button type="button" disabled={busy} onclick={reviewCurrentWorkDetails}
          >Review current work details</button
        >
      {:else}
        <p role="status">This work was removed. Your draft is still here.</p>
        <button type="button" disabled={busy} onclick={keepWorkAsNewDraft}>Keep as new draft</button
        >
      {/if}
    {/if}
    <button class="primary" disabled={busy || workEditConflict} type="submit"
      >{editing ? 'Save metadata' : 'Add work'}</button
    >
    {#if editing}
      <button type="button" disabled={busy} onclick={resetWorkForm}>Cancel edit</button>
    {/if}
  </form>
  {#if error}<p role="alert">{error}</p>{/if}
  {#if notice}<p role="status">{notice}</p>{/if}
  {#if lastWorkEdit}
    <button class="ghost" disabled={busy} onclick={() => void undoEdit()}>Undo metadata edit</button
    >
  {/if}
</section>

{#if data.works.length}
  <section class="card stack">
    <h2>Works</h2>
    <input type="search" aria-label="Search journal" bind:value={query} />
    <label class="field"
      >Select work <select
        aria-label="Select work"
        bind:value={selected}
        disabled={busy}
        onchange={() => {
          resetSelectedSessionTargets();
          resetEdition();
        }}
      >
        {#each visible as item (item.id)}<option value={item.id}
            >{item.title} · {item.category}</option
          >{/each}
      </select></label
    >
    {#if work}
      <strong>{work.title}</strong>
      <p>{work.creator} {work.edition} · {work.status}</p>
      <label class="field"
        >Change status <select
          value={work.status}
          disabled={busy}
          onchange={(event) => {
            const next = event.currentTarget.value as WorkStatus;
            if (work) void changeStatus(work.id, next, work.status);
          }}
          ><option value="planned">Planned</option><option value="wishlist">Wishlist</option><option
            value="active">In progress</option
          ><option value="finished">Finished (self-reported)</option></select
        ></label
      >
      {#if lastStatusChange}
        <button class="ghost" disabled={busy} onclick={() => void undoStatus()}
          >Undo status change</button
        >
      {/if}
      <p>{work.note}</p>
      <button
        disabled={busy}
        onclick={() => {
          if (!work) return;
          editing = work.id;
          editBaseline = journalWorkDetails(work);
          workEditConflict = false;
          title = work.title;
          creator = work.creator;
          edition = work.edition;
          note = work.note;
          category = work.category;
          status = work.status;
        }}>Edit work metadata in form above</button
      >
      {#if work.category === 'book'}
        <h2>Book editions</h2>
        <p class="muted">
          Editions are separate identities under this work. ISBN checksums are validated, not
          verified against a catalog. Existing free-text edition labels stay unchanged.
        </p>
        <form class="stack" onsubmit={submitEdition}>
          <label class="field"
            >Edition label <input
              required
              maxlength="200"
              bind:value={editionLabel}
              disabled={busy}
            /></label
          >
          <label class="field"
            >Format <select bind:value={editionFormat} disabled={busy}
              >{#each EDITION_FORMATS as format (format)}<option value={format}>{format}</option
                >{/each}</select
            ></label
          >
          <label class="field"
            >ISBN-10 or ISBN-13 (optional) <input
              maxlength="32"
              bind:value={editionIsbn}
              disabled={busy}
            /></label
          >
          {#if editionConflict}
            {#if currentEdition}
              <p class="muted">
                Current edition: {currentEdition.label} · {currentEdition.format}{currentEdition.isbn
                  ? ' · ISBN ' + currentEdition.isbn
                  : ''}
              </p>
              <button class="ghost" type="button" disabled={busy} onclick={reviewLatestEdition}
                >Review current edition</button
              >
            {:else}
              <p class="muted">This edition was removed. Your draft is still shown.</p>
            {/if}
          {/if}
          <div class="split">
            <button class="primary" type="submit" disabled={busy || editionConflict}
              >{viewedEdition ? 'Update edition' : 'Add edition'}</button
            ><button type="button" onclick={resetEdition} disabled={busy}>New edition</button>
          </div>
        </form>
        {#each workEditions as item (item.id)}
          <p>{item.label} · {item.format}{item.isbn ? ' · ISBN ' + item.isbn : ''}</p>
          <div class="split">
            <button disabled={busy} onclick={() => editEdition(item)}>Edit edition</button><button
              disabled={busy || data.occurrences.some((row) => row.editionId === item.id)}
              onclick={() => removeEditionAction(item)}>Remove edition</button
            >
          </div>
        {/each}
        {#if lastRemovedEdition}
          <div class="split">
            <span>Edition removed.</span>
            <button class="ghost" disabled={busy} onclick={() => void undoRemoveEdition()}
              >Undo</button
            >
          </div>
        {/if}
        {#if lastEditedEdition}
          <div class="split">
            <span>Edition updated.</span>
            <button class="ghost" disabled={busy} onclick={() => void undoEditionEdit()}
              >Undo edition edit</button
            >
          </div>
        {/if}
      {/if}
      {#key selected}
        <WorkResume workId={selected} />
      {/key}
      <form class="stack" onsubmit={addSession}>
        {#if workEditions.length}<label class="field"
            >Session edition <select bind:value={sessionEdition} disabled={busy}
              ><option value="">Unspecified edition</option
              >{#each workEditions as item (item.id)}<option value={item.id}
                  >{item.label} ({item.format})</option
                >{/each}</select
            ></label
          >{/if}
        <label class="field"
          >Session date <input type="date" bind:value={date} disabled={busy} required /></label
        >
        <label class="field"
          >Reported minutes <input
            type="number"
            min="0"
            max="1440"
            bind:value={minutes}
            disabled={busy}
            required
          /></label
        >
        <label
          ><input type="checkbox" bind:checked={completed} disabled={busy} /> Self-reported completion</label
        >
        {#if sessionConflict}
          <p role="status">
            Draft kept for {sessionConflict.work.title}{sessionConflict.edition
              ? ' · ' + sessionConflict.edition.label + ' (' + sessionConflict.edition.format + ')'
              : ''}. Current target: {work.title} · {sessionTargetEdition
              ? sessionTargetEdition.label + ' (' + sessionTargetEdition.format + ')'
              : 'unspecified edition'}.
          </p>
          <button type="button" disabled={busy} onclick={acceptSessionTarget}
            >Review current session target</button
          >
        {/if}
        <button class="primary" disabled={busy || !!sessionConflict} type="submit"
          >Log session</button
        >
      </form>
      {#each data.occurrences
        .filter((item) => item.workId === selected)
        .slice(-30)
        .reverse() as row (row.id)}
        <div class="split">
          <span
            >{row.date} · {row.minutes} min{row.completed ? ' · completed' : ''} · self-reported{row.editionId
              ? ' · ' + (workEditions.find((item) => item.id === row.editionId)?.label ?? 'edition')
              : ''}</span
          ><button class="ghost" disabled={busy} onclick={() => removeSession(row)}>Remove</button>
        </div>
      {/each}
      {#if lastAddedSession}
        <div class="split">
          <span>Session added.</span>
          <button class="ghost" disabled={busy} onclick={() => void undoAddSession()}>Undo</button>
        </div>
      {/if}
      {#if lastRemoved}
        <div class="split">
          <span>Session removed.</span>
          <button class="ghost" disabled={busy} onclick={() => void undoRemoveSession()}
            >Undo</button
          >
        </div>
      {/if}
      <h2>Bulk sessions (preview before commit)</h2>
      <p class="muted">One line per session: date,minutes,completed (true or false).</p>
      {#if workEditions.length}
        <label class="field"
          >Bulk session edition <select
            bind:value={bulkEdition}
            disabled={busy}
            onchange={invalidateBulkPreview}
            ><option value="">Unspecified edition</option
            >{#each workEditions as item (item.id)}<option value={item.id}>{item.label}</option
              >{/each}</select
          ></label
        >
      {/if}
      <textarea
        aria-label="Bulk session lines"
        bind:value={bulkText}
        rows="6"
        disabled={busy}
        oninput={invalidateBulkPreview}></textarea>
      <div class="split">
        <button type="button" disabled={busy || !bulkText.trim()} onclick={previewBulk}
          >Preview</button
        >
        <button
          type="button"
          disabled={busy ||
            !matchingBulkPreview ||
            matchingBulkPreview.invalid.length > 0 ||
            matchingBulkPreview.valid.length === 0}
          onclick={() => void commitBulk()}>Commit valid sessions</button
        >
      </div>
      {#if matchingBulkPreview}
        <p role="status">
          {matchingBulkPreview.valid.length} valid, {matchingBulkPreview.invalid.length} invalid. Reviewed
          for {matchingBulkPreview.work.title}{matchingBulkPreview.edition
            ? ' · ' +
              matchingBulkPreview.edition.label +
              ' (' +
              matchingBulkPreview.edition.format +
              ')'
            : ' · unspecified edition'}.
        </p>
        {#each matchingBulkPreview.invalid as problem (problem.index)}
          <p role="alert">Line {problem.index + 1}: {problem.reason}</p>
        {/each}
      {:else if bulkNeedsReview || bulkPreview}
        <p role="status">Preview again before committing. Your session lines are still here.</p>
      {/if}
      {#if lastBulkAdded.length}
        <div class="split">
          <span>{lastBulkAdded.length} bulk session(s) added.</span>
          <button class="ghost" disabled={busy} onclick={() => void undoBulk()}>Undo bulk</button>
        </div>
      {/if}

      <h2>Relationships</h2>
      <label class="field"
        >Related work <select aria-label="Related work" bind:value={target} disabled={busy}
          ><option value="">Choose a work</option
          >{#each data.works.filter((item) => item.id !== selected) as item (item.id)}<option
              value={item.id}>{item.title}</option
            >{/each}</select
        ></label
      >
      <label class="field"
        >Relationship <select bind:value={relation} disabled={busy}
          >{#each RELATIONS as item (item)}<option value={item}>{item}</option>{/each}</select
        ></label
      >
      {#if linkConflict}
        <p role="status">
          Draft kept: {linkConflict.from.title} → {linkConflict.relation} → {linkConflict.to.title}.
          Current works: {work.title} → {relation} → {relatedWork?.title ?? 'choose a work'}.
        </p>
        <button type="button" disabled={busy || !relatedWork} onclick={acceptRelationshipTargets}
          >Review current works</button
        >
      {/if}
      <button
        disabled={busy || !relatedWork || !!linkConflict}
        onclick={() => void linkRelationship()}>Link works</button
      >
      {#if lastAddedEdge}
        <div class="split">
          <span>Relationship saved.</span>
          <button class="ghost" disabled={busy} onclick={() => void undoLinkRelationship()}
            >Undo</button
          >
        </div>
      {/if}
      {#if lastRemovedEdge}
        <div class="split">
          <span>Relationship removed.</span>
          <button class="ghost" disabled={busy} onclick={() => void undoUnlinkRelationship()}
            >Undo</button
          >
        </div>
      {/if}
      {#each data.edges.filter((edge) => edge.from === selected || edge.to === selected) as edge (edge.id)}
        <div class="split">
          <span
            >{data.works.find((item) => item.id === edge.from)?.title} → {edge.relation} → {data.works.find(
              (item) => item.id === edge.to,
            )?.title}</span
          ><button class="ghost" disabled={busy} onclick={() => unlinkRelationship(edge)}
            >Unlink</button
          >
        </div>
      {/each}
      <details ontoggle={(event) => (mediaGraphExpanded = event.currentTarget.open)}>
        <summary>Explore cross-media relationships</summary>
        <p class="muted">
          Uses your saved links only, up to two steps. Nothing is inferred or sent.
        </p>
        {#if crossMedia.length === 0}
          <p>No different-media works connected within two saved links.</p>
        {:else}
          <p>
            {crossMedia.length} connected works{crossMedia.length > 30 ? ' (first 30 shown)' : ''}
          </p>
          <p>
            {crossMediaSummary.direct} direct · {crossMediaSummary.twoSteps} two-link ·
            {crossMediaSummary.categories.length} other categories
          </p>
          <p class="muted">
            {crossMediaSummary.categories
              .map(([category, count]) => category + ' (' + count + ')')
              .join(' · ')}
          </p>
          <ol>
            {#each crossMedia.slice(0, 30) as path (path.work.id)}
              <li>
                <strong>{path.work.title} · {path.work.category}</strong>
                <ol>
                  {#each path.steps as step (step.edge.id)}
                    <li>
                      {step.forward ? step.from.title : step.to.title} → {step.edge.relation} → {step.forward
                        ? step.to.title
                        : step.from.title}
                    </li>
                  {/each}
                </ol>
              </li>
            {/each}
          </ol>
        {/if}
        <details>
          <summary>Self-reported session totals</summary>
          <p class="muted">
            Minutes are from sessions you entered. Links and automatic observations do not add time.
          </p>
          {#if localTotals.length}
            <ul>
              {#each localTotals as row (row.category)}
                <li>
                  {row.category}: {row.minutes} min · {row.sessions} logged sessions · {row.completedSessions}
                  marked complete
                </li>
              {/each}
            </ul>
          {:else}
            <p>No sessions logged.</p>
          {/if}
        </details>
      </details>
      <button class="danger" disabled={busy} onclick={removeWorkAction}>Delete work</button>
      {#if lastAddedWork}
        <div class="split">
          <span>Work saved.</span>
          <button class="ghost" disabled={busy} onclick={() => void undoAddWork()}>Undo</button>
        </div>
      {/if}
    {/if}
  </section>
  <section class="card stack">
    <h2>Selective export</h2>
    <p class="muted">
      Exports work identity and links. Private notes and dated sessions are excluded by default.
      Nothing is sent to a tracking provider.
    </p>
    <label><input type="checkbox" bind:checked={includeNotes} /> Include private notes</label>
    <label
      ><input type="checkbox" bind:checked={includeActivity} /> Include dated sessions, identity links,
      reading bookmarks and listened chapters</label
    >
    <div class="split">
      <button onclick={() => download('json')}>Export JSON</button><button
        onclick={() => download('jsonl')}>Export JSONL</button
      >
    </div>
  </section>
{/if}
{#if lastRemovedWork}
  <section class="card split" aria-label="Recently deleted work">
    <span>Work deleted.</span>
    <button class="ghost" disabled={busy} onclick={() => void undoRemoveWork()}
      >Undo work deletion</button
    >
  </section>
{/if}
<JournalRestore onrestored={refresh}>
  <TrackerImport onrestored={refresh} />
  <ImportWizard onrestored={refresh} />
  <GoodreadsImport onrestored={refresh} />
  <LetterboxdImport onrestored={refresh} />
</JournalRestore>
<LongformActivity />
<PdfBookmarks />
<PdfObservations />
<MusicCapture />
<MusicImport />
<GameImport />
<GameSessions />
<NativeMediaImport />

<style>
p,
strong,
span {
  overflow-wrap: anywhere;
}
</style>
