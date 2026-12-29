<script lang="ts">
import { onMount } from 'svelte';
import { applicationLedger } from '../../core/ledger/runtime';
import {
  BOOKMARK_UNITS,
  JOURNAL_KEY,
  changeJournal,
  removeListenedChapter,
  listenedChapterSnapshot,
  ListenedChapterReviewChanged,
  type ListenedChapter,
  restoreListenedChapter,
  removeReadingBookmark,
  restoreReadingBookmark,
  readJournal,
  saveReadingBookmarkReversible,
  undoReadingBookmarkChanges,
  readingBookmark,
  BookmarkReviewChanged,
  ProgressTargetChanged,
  reviewProgressTarget,
  requireReviewedProgressTarget,
  type ReviewedProgressTarget,
  type Journal,
  type ReadingBookmarkChange,
  type ReadingBookmark,
  type RemovedReadingBookmark,
  type RemovedListenedChapter,
} from '../../core/journal';
import {
  markAudiobookChapterListenedReversible,
  recordObservedAudiobookChapter,
  saveAudiobookBookmarkReversible,
  undoAudiobookBookmark,
  undoAudiobookListened,
  type AudiobookBookmarkChange,
  type AudiobookBookmarkReview,
  type ListenedChapterChange,
} from '../../core/audiobook-progress';
import { onLocalChange } from '../../core/storage';
import {
  ALTERNATE_RESUME_KEY,
  ALTERNATE_UNITS,
  alternateResumeUrl,
  readAlternateResumes,
  removeAlternateResume,
  saveAlternateResume,
  type AlternateResumeMap,
  type AlternateUnit,
} from '../../core/alternate-resume';
import { collectResumeSource, type WorkResumeSource } from '../../core/work-resume';
import { mediaLabel } from '../../ui/format';
import type { MediaKind } from '../../types';

let { workId }: { workId: string } = $props();
let data = $state<Journal>({ version: 1, works: [], occurrences: [], edges: [] });
let sources = $state<WorkResumeSource[]>([]);
let editionId = $state('');
let unit = $state<ReadingBookmark['unit']>('page');
let position = $state<number | undefined>(1);
let total = $state<number | undefined>();
let audioEditionId = $state('');
let audioChapter = $state<number | undefined>();
let audioSeconds = $state<number | undefined>();
let observedChapter = $state<number | undefined>();
let observedSeconds = $state<number | undefined>();
let chapterSeconds = $state<number | undefined>();
let busy = $state(false);
let loading = $state(false);
let note = $state('');
let readingTargetConflict = $state.raw<ReviewedProgressTarget | null>(null);
let audioTargetConflict = $state.raw<ReviewedProgressTarget | null>(null);
let sourceNote = $state('');
// Undo records are immutable and go back to browser storage, which cannot clone Svelte proxies.
type ProgressRemoval<T> = { target: ReviewedProgressTarget; removed: T };
let lastRemovedBookmark = $state.raw<ProgressRemoval<RemovedReadingBookmark> | null>(null);
let lastRemovedListened = $state.raw<ProgressRemoval<RemovedListenedChapter> | null>(null);
let lastEditedBookmark = $state.raw<ReadingBookmarkChange | null>(null);
let readingReview:
  | { editionId: string; unit: ReadingBookmark['unit']; expected: ReadingBookmark | undefined }
  | undefined;
let audioReview: { editionId: string; expected: AudiobookBookmarkReview } | undefined;
let lastListenedChange = $state.raw<{
  target: ReviewedProgressTarget;
  change: ListenedChapterChange;
} | null>(null);
let lastBookmarkChange = $state.raw<AudiobookBookmarkChange | null>(null);
let listenedChanged = $state(false);
let alternates = $state<AlternateResumeMap[]>([]);
let alternateLabel = $state('');
let alternateKind = $state<MediaKind>('movie');
let alternateUrl = $state('');
let alternateUnit = $state<AlternateUnit>('none');
let alternateNote = $state('');
let disposed = false;
let version = 0;
let historyNotice = 0;
let sourcesRevision: number | undefined;
const editions = $derived((data.editions ?? []).filter((row) => row.workId === workId));
const audioEditions = $derived(editions.filter((row) => row.format === 'audiobook'));
const currentReadingEdition = $derived(editions.find((row) => row.id === editionId));
const currentAudioEdition = $derived(audioEditions.find((row) => row.id === audioEditionId));
const bookmarks = $derived((data.readingBookmarks ?? []).filter((row) => row.workId === workId));
const listened = $derived((data.listenedChapters ?? []).filter((row) => row.workId === workId));
const linkCount = $derived((data.libraryLinks ?? []).filter((row) => row.workId === workId).length);

function clearUndo() {
  lastRemovedBookmark = null;
  lastEditedBookmark = null;
  lastRemovedListened = null;
  lastListenedChange = null;
  lastBookmarkChange = null;
  listenedChanged = false;
}

async function refresh() {
  try {
    const result = await readJournal();
    if (!disposed) {
      data = result;
      if (!editions.some((row) => row.id === editionId)) editionId = editions[0]?.id ?? '';
      const audio = (result.editions ?? []).filter(
        (row) => row.workId === workId && row.format === 'audiobook',
      );
      if (!audio.some((row) => row.id === audioEditionId)) audioEditionId = audio[0]?.id ?? '';
    }
  } catch {
    if (!disposed) note = 'Unable to load bookmarks.';
  }
}

const MEDIA_KINDS: readonly MediaKind[] = ['movie', 'show', 'anime', 'manga', 'novel'];

async function loadAlternates() {
  try {
    const rows = await readAlternateResumes(workId);
    if (!disposed) alternates = rows;
  } catch {
    if (!disposed) alternateNote = 'Unable to read alternate sources.';
  }
}

function invalidateSources(message = '') {
  version++;
  sources = [];
  sourcesRevision = undefined;
  loading = false;
  sourceNote = message;
}

async function recheckSources() {
  const expected = sourcesRevision;
  if (expected === undefined) return;
  const generation = version;
  let current: number | undefined;
  try {
    current = await (await applicationLedger()).historyProjectionRevision();
  } catch {
    // An unavailable ledger cannot attest that a displayed source still exists.
  }
  if (!disposed && version === generation && current !== expected)
    invalidateSources('History changed or is unavailable. Find linked sources again.');
}

function checkVisibleSources() {
  if (document.visibilityState === 'visible') void recheckSources();
}

onMount(() => {
  void refresh();
  void loadAlternates();
  const off = onLocalChange(
    () => {
      invalidateSources();
      void refresh();
    },
    (key) => key === JOURNAL_KEY,
  );
  const offAlternates = onLocalChange(
    () => void loadAlternates(),
    (key) => key === ALTERNATE_RESUME_KEY,
  );
  const offHistory = onLocalChange(
    () => {
      historyNotice++;
      void recheckSources();
    },
    (key) => key === 'history',
  );
  window.addEventListener('focus', checkVisibleSources);
  document.addEventListener('visibilitychange', checkVisibleSources);
  return () => {
    disposed = true;
    version++;
    off();
    offAlternates();
    offHistory();
    window.removeEventListener('focus', checkVisibleSources);
    document.removeEventListener('visibilitychange', checkVisibleSources);
  };
});

async function saveAlternate(event: SubmitEvent) {
  event.preventDefault();
  if (busy) return;
  busy = true;
  alternateNote = '';
  try {
    await saveAlternateResume({
      workId,
      kind: alternateKind,
      label: alternateLabel,
      url: alternateUrl,
      unit: alternateUnit,
    });
    alternateLabel = '';
    alternateUrl = '';
    await loadAlternates();
    alternateNote = 'Alternate source saved.';
  } catch (error) {
    alternateNote = error instanceof Error ? error.message : 'Unable to save alternate source.';
  } finally {
    busy = false;
  }
}

async function removeAlternate(id: string) {
  if (busy || !window.confirm('Remove this alternate source?')) return;
  busy = true;
  alternateNote = '';
  try {
    await removeAlternateResume(id);
    await loadAlternates();
    alternateNote = 'Alternate source removed.';
  } catch (error) {
    alternateNote = error instanceof Error ? error.message : 'Unable to remove alternate source.';
  } finally {
    busy = false;
  }
}

function alternateHref(row: AlternateResumeMap): string {
  const latest = sources.find(({ event }) => event.state.kind === row.kind)?.event;
  return (latest ? alternateResumeUrl(row, latest) : undefined) ?? row.url;
}

async function loadSources() {
  const current = ++version;
  loading = true;
  sourceNote = '';
  sources = [];
  sourcesRevision = undefined;
  try {
    const journal = await readJournal();
    const links = new Map(
      (journal.libraryLinks ?? [])
        .filter((row) => row.workId === workId)
        .map((row) => [row.key, row]),
    );
    const ledger = await applicationLedger();
    const revision = await ledger.historyProjectionRevision();
    const found = new Map<string, WorkResumeSource>();
    let cursor: [number, string] | undefined;
    let count = 0;
    while (links.size && count < 25000 && found.size < links.size) {
      const batch = await ledger.historyPage(250, cursor);
      if (disposed || current !== version) return;
      for (const event of batch) collectResumeSource(found, links, event);
      count += batch.length;
      if (batch.length < 250) break;
      const tail = batch.at(-1)!;
      cursor = [tail.createdAt, tail.id];
    }
    const noticed = historyNotice;
    const finalRevision = await ledger.historyProjectionRevision();
    if (disposed || current !== version) return;
    if (revision !== finalRevision || noticed !== historyNotice) {
      invalidateSources('History changed. Find linked sources again.');
      return;
    }
    sourcesRevision = revision;
    sources = [...found.values()].sort((a, b) => b.event.createdAt - a.event.createdAt);
    sourceNote =
      sources.length +
      ' linked source(s) found in retained history.' +
      (count >= 25000 ? ' Search limited to the most recent 25,000 rows.' : '');
  } catch {
    if (!disposed && current === version) sourceNote = 'Unable to read linked sources.';
  } finally {
    if (!disposed && current === version) loading = false;
  }
}

function captureProgressTarget(selectedEditionId: string) {
  const target = reviewProgressTarget(data, workId, selectedEditionId);
  if (!target) note = 'Choose an existing edition before saving progress.';
  return target;
}

function writeProgress(target: ReviewedProgressTarget, edit: (value: Journal) => Journal) {
  return changeJournal((value) => {
    requireReviewedProgressTarget(value, target);
    return edit(value);
  });
}

async function recoverProgressTarget(
  cause: unknown,
  target: ReviewedProgressTarget,
  kind: 'reading' | 'audio',
) {
  if (!(cause instanceof ProgressTargetChanged)) return;
  if (kind === 'reading') readingTargetConflict = target;
  else audioTargetConflict = target;
  await refresh();
}

function reviewCurrentReading() {
  if (busy || !currentReadingEdition) return;
  readingReview = undefined;
  reviewReadingDraft();
  readingTargetConflict = null;
  note = '';
}

function reviewCurrentAudio() {
  if (busy || !currentAudioEdition) return;
  audioReview = undefined;
  reviewAudioDraft();
  audioTargetConflict = null;
  note = '';
}

function reviewReadingDraft() {
  if (readingReview?.editionId === editionId && readingReview.unit === unit) return;
  const row = readingBookmark(data, editionId, unit);
  readingReview = { editionId, unit, expected: row ? { ...row } : undefined };
}

function reviewAudioDraft() {
  if (audioReview?.editionId === audioEditionId) return;
  const chapter = readingBookmark(data, audioEditionId, 'chapter');
  const seconds = readingBookmark(data, audioEditionId, 'seconds');
  audioReview = {
    editionId: audioEditionId,
    expected: {
      chapter: chapter ? { ...chapter } : undefined,
      seconds: seconds ? { ...seconds } : undefined,
    },
  };
}

function edit(row: ReadingBookmark) {
  readingReview = { editionId: row.editionId, unit: row.unit, expected: { ...row } };
  editionId = row.editionId;
  unit = row.unit;
  position = row.position;
  total = row.total;
}

async function save(event: SubmitEvent) {
  event.preventDefault();
  if (!editionId || position === undefined || busy || readingTargetConflict) return;
  const target = captureProgressTarget(editionId);
  if (!target) return;
  const fields = { workId, editionId, unit, position, total };
  reviewReadingDraft();
  const review = readingReview!;
  busy = true;
  note = '';
  try {
    let change: ReadingBookmarkChange | undefined;
    await writeProgress(target, (value) => {
      const result = saveReadingBookmarkReversible(value, fields, Date.now(), review);
      change = result.change.previous ? result.change : undefined;
      return result.data;
    });
    clearUndo();
    lastEditedBookmark = change ?? null;
    readingReview = undefined;
    await refresh();
    note = 'Manual bookmark saved.';
  } catch (error) {
    await recoverProgressTarget(error, target, 'reading');
    if (error instanceof BookmarkReviewChanged) {
      await refresh();
      const current = readingBookmark(data, fields.editionId, fields.unit);
      position = current?.position;
      total = current?.total;
      readingReview = undefined;
    }
    note = error instanceof Error ? error.message : 'Unable to save bookmark.';
  } finally {
    busy = false;
  }
}

async function undoBookmarkEdit() {
  const change = lastEditedBookmark;
  if (!change || busy) return;
  busy = true;
  note = '';
  try {
    await changeJournal((value) => undoReadingBookmarkChanges(value, [change]));
    lastEditedBookmark = null;
    await refresh();
    note = 'Bookmark restored.';
  } catch (error) {
    if (error instanceof BookmarkReviewChanged) {
      lastEditedBookmark = null;
      await refresh();
    }
    note = error instanceof Error ? error.message : 'Unable to restore bookmark.';
  } finally {
    busy = false;
  }
}

function noteRemovalError(error: unknown, fallback: string, action: 'remove' | 'restore') {
  if (error instanceof ProgressTargetChanged) {
    note =
      action === 'remove'
        ? 'The work or edition changed. Review the current progress before removing.'
        : 'The work or edition changed. Nothing was restored.';
  } else {
    note = error instanceof Error ? error.message : fallback;
  }
}

async function remove(row: ReadingBookmark) {
  if (busy) return;
  const reviewed = { ...row };
  const target = captureProgressTarget(reviewed.editionId);
  if (!target || !window.confirm('Remove this manual bookmark?')) return;
  busy = true;
  note = '';
  try {
    let removed: RemovedReadingBookmark | undefined;
    await writeProgress(target, (value) => {
      const result = removeReadingBookmark(value, reviewed.id, reviewed);
      removed = result.removed;
      return result.data;
    });
    if (removed) {
      clearUndo();
      lastRemovedBookmark = { target, removed };
      note = 'Bookmark removed. Undo is available.';
    }
    await refresh();
  } catch (error) {
    if (error instanceof BookmarkReviewChanged || error instanceof ProgressTargetChanged)
      await refresh();
    noteRemovalError(error, 'Unable to remove bookmark.', 'remove');
  } finally {
    busy = false;
  }
}

async function undoRemoveBookmark() {
  const receipt = lastRemovedBookmark;
  if (!receipt || busy) return;
  busy = true;
  note = '';
  try {
    await writeProgress(receipt.target, (value) => restoreReadingBookmark(value, receipt.removed));
    lastRemovedBookmark = null;
    await refresh();
    note = 'Bookmark restored.';
  } catch (error) {
    await refresh();
    noteRemovalError(error, 'Unable to restore bookmark.', 'restore');
  } finally {
    busy = false;
  }
}

async function saveAudio(event: SubmitEvent) {
  event.preventDefault();
  if (!audioEditionId || audioChapter === undefined || busy || audioTargetConflict) return;
  const target = captureProgressTarget(audioEditionId);
  if (!target) return;
  reviewAudioDraft();
  const review = audioReview!.expected;
  const chapter = audioChapter;
  const seconds = audioSeconds;
  busy = true;
  note = '';
  try {
    let change: AudiobookBookmarkChange | undefined;
    await writeProgress(target, (value) => {
      const result = saveAudiobookBookmarkReversible(
        value,
        {
          workId: target.work.id,
          editionId: target.edition.id,
          chapter,
          ...(seconds !== undefined ? { seconds } : {}),
        },
        Date.now(),
        review,
      );
      change = result.change;
      return result.data;
    });
    clearUndo();
    lastBookmarkChange = change ?? null;
    audioReview = undefined;
    await refresh();
    note = 'Audiobook bookmark saved.';
  } catch (error) {
    await recoverProgressTarget(error, target, 'audio');
    if (error instanceof BookmarkReviewChanged) {
      await refresh();
      audioChapter = readingBookmark(data, target.edition.id, 'chapter')?.position;
      audioSeconds = readingBookmark(data, target.edition.id, 'seconds')?.position;
      audioReview = undefined;
    }
    note = error instanceof Error ? error.message : 'Unable to save audiobook bookmark.';
  } finally {
    busy = false;
  }
}

async function undoBookmarkSave() {
  const change = lastBookmarkChange;
  if (!change || busy) return;
  busy = true;
  note = '';
  try {
    await changeJournal((value) => undoAudiobookBookmark(value, change));
    lastBookmarkChange = null;
    await refresh();
    note = 'Audiobook bookmark restored.';
  } catch (error) {
    if (error instanceof BookmarkReviewChanged) {
      lastBookmarkChange = null;
      await refresh();
    }
    note = error instanceof Error ? error.message : 'Unable to restore audiobook bookmark.';
  } finally {
    busy = false;
  }
}

async function markListened() {
  if (!audioEditionId || audioChapter === undefined || busy || audioTargetConflict) return;
  const target = captureProgressTarget(audioEditionId);
  if (!target) return;
  const chapter = audioChapter;
  busy = true;
  note = '';
  try {
    let change: ListenedChapterChange | undefined;
    await writeProgress(target, (value) => {
      const result = markAudiobookChapterListenedReversible(value, {
        workId: target.work.id,
        editionId: target.edition.id,
        chapter,
      });
      change = result.change;
      return result.data;
    });
    clearUndo();
    lastListenedChange = change ? { target, change } : null;
    listenedChanged = Boolean(change);
    await refresh();
    note = 'Chapter marked listened.';
  } catch (error) {
    await recoverProgressTarget(error, target, 'audio');
    note = error instanceof Error ? error.message : 'Unable to mark chapter listened.';
  } finally {
    busy = false;
  }
}

async function recordObserved(event: SubmitEvent) {
  event.preventDefault();
  if (
    !audioEditionId ||
    observedChapter === undefined ||
    observedSeconds === undefined ||
    chapterSeconds === undefined ||
    busy ||
    audioTargetConflict
  )
    return;
  const target = captureProgressTarget(audioEditionId);
  if (!target) return;
  const chapter = observedChapter;
  const heard = observedSeconds;
  const length = chapterSeconds;
  busy = true;
  note = '';
  try {
    let alreadyConfirmed = false;
    await writeProgress(target, (value) => {
      alreadyConfirmed = Boolean(
        value.listenedChapters?.some(
          (row) =>
            row.editionId === target.edition.id &&
            row.chapter === chapter &&
            row.evidence === 'user-confirmed',
        ),
      );
      return recordObservedAudiobookChapter(value, {
        workId: target.work.id,
        editionId: target.edition.id,
        chapter,
        observedSeconds: heard,
        chapterSeconds: length,
      });
    });
    clearUndo();
    await refresh();
    if (alreadyConfirmed) note = 'Chapter already marked listened.';
    else if (heard >= length) note = 'Observed chapter recorded.';
    else note = 'Observed listening did not cover the chapter.';
  } catch (error) {
    await recoverProgressTarget(error, target, 'audio');
    note = error instanceof Error ? error.message : 'Unable to record observed chapter.';
  } finally {
    busy = false;
  }
}

async function undoListened() {
  const receipt = lastListenedChange;
  if (!listenedChanged || busy || !receipt) return;
  busy = true;
  note = '';
  try {
    await writeProgress(receipt.target, (value) => undoAudiobookListened(value, receipt.change));
    lastListenedChange = null;
    listenedChanged = false;
    await refresh();
    note = 'Listened chapter restored.';
  } catch (error) {
    await refresh();
    noteRemovalError(error, 'Unable to restore listened chapter.', 'restore');
  } finally {
    busy = false;
  }
}

async function removeListened(row: ListenedChapter) {
  if (busy) return;
  const reviewed = listenedChapterSnapshot(row);
  const target = captureProgressTarget(reviewed.editionId);
  if (!target || !window.confirm('Remove this listened chapter?')) return;
  busy = true;
  note = '';
  try {
    let removed: RemovedListenedChapter | undefined;
    await writeProgress(target, (value) => {
      const result = removeListenedChapter(value, reviewed.id, reviewed);
      removed = result.removed;
      return result.data;
    });
    if (removed) {
      clearUndo();
      lastRemovedListened = { target, removed };
      note = 'Listened chapter removed. Undo is available.';
    }
    await refresh();
  } catch (error) {
    if (error instanceof ListenedChapterReviewChanged || error instanceof ProgressTargetChanged)
      await refresh();
    noteRemovalError(error, 'Unable to remove listened chapter.', 'remove');
  } finally {
    busy = false;
  }
}

async function undoRemoveListened() {
  const receipt = lastRemovedListened;
  if (!receipt || busy) return;
  busy = true;
  note = '';
  try {
    await writeProgress(receipt.target, (value) => restoreListenedChapter(value, receipt.removed));
    lastRemovedListened = null;
    await refresh();
    note = 'Listened chapter restored.';
  } catch (error) {
    await refresh();
    noteRemovalError(error, 'Unable to restore listened chapter.', 'restore');
  } finally {
    busy = false;
  }
}
</script>

<details class="card">
  <summary>Resume this work</summary>
  {#if readingTargetConflict}
    <p role="status">
      Reading draft kept for {readingTargetConflict.edition.label}. Current edition:
      {currentReadingEdition?.label ?? 'no available edition'}.
    </p>
    <button type="button" disabled={busy || !currentReadingEdition} onclick={reviewCurrentReading}
      >Review current reading edition</button
    >
  {/if}
  {#if audioTargetConflict}
    <p role="status">
      Audiobook draft kept for {audioTargetConflict.edition.label}. Current audiobook:
      {currentAudioEdition?.label ?? 'no available audiobook'}.
    </p>
    <button type="button" disabled={busy || !currentAudioEdition} onclick={reviewCurrentAudio}
      >Review current audiobook edition</button
    >
  {/if}
  <p class="muted">
    Reopen the original source from each explicitly linked Library identity. Positions and chapter
    numbers are never converted between editions or sites. Links containing unknown query parameters
    or fragments are excluded.
  </p>
  <button disabled={loading || !linkCount} onclick={loadSources}
    >Find linked sources ({linkCount})</button
  >
  {#if sourceNote}<p role="status">{sourceNote}</p>{/if}
  {#each sources as row (row.key)}
    <p>
      {row.event.state.rawTitle} · {mediaLabel(row.event.state) ?? 'Original item'} · {row.event
        .startedOnly
        ? 'Started'
        : 'Recorded'} · {new Date(row.event.createdAt).toLocaleString()}
    </p>
    <p class="muted">
      {editions.find((item) => item.id === row.editionId)?.label ?? 'Edition unspecified'} · {new URL(
        row.url,
      ).hostname}
    </p>
    <a href={row.url} target="_blank" rel="noopener noreferrer">Reopen original source</a>
  {/each}
  <h3>Alternate sources</h3>
  <p class="muted">
    Save an explicit alternate URL for this work. Resume time is added only when you choose an
    explicit seconds equivalence and the URL supports a timestamp. Links with unknown query
    parameters or fragments are rejected.
  </p>
  <form class="stack" onsubmit={saveAlternate}>
    <label class="field"
      >Alternate source label <input
        type="text"
        maxlength="100"
        required
        bind:value={alternateLabel}
        disabled={busy}
      /></label
    >
    <label class="field"
      >Alternate source kind <select bind:value={alternateKind} disabled={busy}
        >{#each MEDIA_KINDS as item (item)}<option value={item}>{item}</option>{/each}</select
      ></label
    >
    <label class="field"
      >Alternate source URL <input
        type="url"
        maxlength="2048"
        required
        bind:value={alternateUrl}
        disabled={busy}
      /></label
    >
    <label class="field"
      >Resume time equivalence <select bind:value={alternateUnit} disabled={busy}
        >{#each ALTERNATE_UNITS as item (item)}<option value={item}>{item}</option>{/each}</select
      ></label
    >
    <button class="primary" type="submit" disabled={busy}>Save alternate source</button>
  </form>
  {#if alternateNote}<p role="status">{alternateNote}</p>{/if}
  {#each alternates as row (row.id)}
    <p>
      {row.label} · {row.kind} · {row.unit === 'seconds'
        ? 'Explicit seconds equivalence'
        : 'No position conversion'}
    </p>
    <div class="split">
      <a href={alternateHref(row)} target="_blank" rel="noopener noreferrer"
        >Open alternate source</a
      ><button type="button" disabled={busy} onclick={() => void removeAlternate(row.id)}
        >Remove alternate source</button
      >
    </div>
  {/each}
  {#if editions.length}
    <h3>Edition-specific bookmarks</h3>
    <p class="muted">
      Self-reported position only. Saving a bookmark does not create a reading session or mark
      anything finished. Each edition and unit has its own bookmark.
    </p>
    <form class="stack" onsubmit={save}>
      <label class="field"
        >Bookmark edition <select bind:value={editionId} disabled={busy}
          >{#each editions as item (item.id)}<option value={item.id}
              >{item.label} · {item.format}</option
            >{/each}</select
        ></label
      >
      <label class="field"
        >Position unit <select bind:value={unit} disabled={busy}
          >{#each BOOKMARK_UNITS as item (item)}<option value={item}>{item}</option>{/each}</select
        ></label
      >
      <label class="field"
        >Position <input
          type="number"
          min="0"
          step={unit === 'chapter' ? 'any' : '1'}
          required
          bind:value={position}
          onfocus={reviewReadingDraft}
          oninput={reviewReadingDraft}
          disabled={busy}
        /></label
      >
      <label class="field"
        >Total (optional) <input
          type="number"
          min="0"
          step={unit === 'chapter' ? 'any' : '1'}
          bind:value={total}
          onfocus={reviewReadingDraft}
          oninput={reviewReadingDraft}
          disabled={busy}
        /></label
      >
      <button class="primary" type="submit" disabled={busy || !!readingTargetConflict}
        >Save reading bookmark</button
      >
    </form>
    {#if lastEditedBookmark}
      <div class="split undo">
        <span>Bookmark updated.</span>
        <button class="ghost" disabled={busy} onclick={() => void undoBookmarkEdit()}
          >Undo bookmark edit</button
        >
      </div>
    {/if}
    {#each bookmarks as row (row.id)}
      <p>
        {editions.find((item) => item.id === row.editionId)?.label} · {row.unit}
        {row.position}{row.total === undefined ? '' : ' / ' + row.total}
      </p>
      <div class="split">
        <button disabled={busy} onclick={() => edit(row)}>Edit bookmark</button><button
          disabled={busy}
          onclick={() => remove(row)}>Remove bookmark</button
        >
      </div>
    {/each}
    {#if lastRemovedBookmark}
      <div class="split undo">
        <span>Bookmark removed.</span>
        <button class="ghost" disabled={busy} onclick={() => void undoRemoveBookmark()}>Undo</button
        >
      </div>
    {/if}
    {#if audioEditions.length}
      <h3>Audiobook chapters</h3>
      <p class="muted">
        Choose an audiobook edition, then save a chapter bookmark and optional listening resume
        position in seconds. Mark chapters listened yourself; observed listening marks a chapter
        only when its supplied listening time covers the chapter length. These actions do not change
        the work status or log a session.
      </p>
      <label class="field"
        >Audiobook edition <select bind:value={audioEditionId} disabled={busy}
          >{#each audioEditions as item (item.id)}<option value={item.id}>{item.label}</option
            >{/each}</select
        ></label
      >
      <form class="stack" onsubmit={saveAudio}>
        <label class="field"
          >Chapter number <input
            type="number"
            min="0"
            step="any"
            required
            bind:value={audioChapter}
            onfocus={reviewAudioDraft}
            oninput={reviewAudioDraft}
            disabled={busy}
          /></label
        >
        <label class="field"
          >Resume position (seconds, optional) <input
            type="number"
            min="0"
            step="1"
            bind:value={audioSeconds}
            onfocus={reviewAudioDraft}
            oninput={reviewAudioDraft}
            disabled={busy}
          /></label
        >
        <div class="split">
          <button class="primary" type="submit" disabled={busy || !!audioTargetConflict}
            >Save audiobook bookmark</button
          ><button type="button" disabled={busy || !!audioTargetConflict} onclick={markListened}
            >Mark chapter listened</button
          >
        </div>
      </form>
      {#if lastBookmarkChange}
        <div class="split undo">
          <span>Audiobook bookmark changed.</span>
          <button class="ghost" disabled={busy} onclick={() => void undoBookmarkSave()}
            >Undo bookmark change</button
          >
        </div>
      {/if}
      <form class="stack" onsubmit={recordObserved}>
        <label class="field"
          >Observed chapter <input
            type="number"
            min="0"
            step="any"
            required
            bind:value={observedChapter}
            disabled={busy}
          /></label
        >
        <label class="field"
          >Observed listening seconds <input
            type="number"
            min="0"
            step="1"
            required
            bind:value={observedSeconds}
            disabled={busy}
          /></label
        >
        <label class="field"
          >Chapter length seconds <input
            type="number"
            min="0"
            step="1"
            required
            bind:value={chapterSeconds}
            disabled={busy}
          /></label
        >
        <button class="primary" type="submit" disabled={busy || !!audioTargetConflict}
          >Record observed chapter</button
        >
      </form>
      {#if listenedChanged}
        <div class="split undo">
          <span>Listened chapter changed.</span>
          <button class="ghost" disabled={busy} onclick={() => void undoListened()}
            >Undo listened change</button
          >
        </div>
      {/if}
      {#each listened as row (row.id)}
        <div class="split">
          <span
            >{editions.find((item) => item.id === row.editionId)?.label ?? 'Edition'} · chapter {row.chapter}
            · {row.evidence}</span
          ><button disabled={busy} onclick={() => removeListened(row)}
            >Remove listened chapter</button
          >
        </div>
      {/each}
      {#if lastRemovedListened}
        <div class="split undo">
          <span>Listened chapter removed.</span>
          <button class="ghost" disabled={busy} onclick={() => void undoRemoveListened()}
            >Undo</button
          >
        </div>
      {/if}
    {/if}
  {/if}
  {#if note}<p role="status">{note}</p>{/if}
</details>

<style>
p {
  overflow-wrap: anywhere;
}

.split {
  flex-wrap: wrap;
}

@media (max-width: 480px) {
  .undo {
    flex-direction: column;
    align-items: flex-start;
    gap: 0.25rem;
  }
}
</style>
