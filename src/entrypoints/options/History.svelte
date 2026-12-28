<script lang="ts">
import { browser } from 'wxt/browser';
import EpisodeReviewPreview from './EpisodeReviewPreview.svelte';
import HistoryRetryReview from './HistoryRetryReview.svelte';
import { requiresUnitReview } from '../../core/unit-rules';
import NetflixImport from './NetflixImport.svelte';
import PrimeVideoImport from './PrimeVideoImport.svelte';
import YouTubeImport from './YouTubeImport.svelte';
import { onMount, tick } from 'svelte';
import { debounce } from '../../core/debounce';
import ManualHistoryForm from './ManualHistoryForm.svelte';
import { isManualHistoryRecord } from '../../core/manual-history-record';
import {
  deleteManualHistory,
  MANUAL_HISTORY_UNDO_MS,
  undoManualHistoryDeletion,
  type ManualHistoryUndo,
} from '../../core/manual-history';
import { applicationLedger, usesLedger } from '../../core/ledger/runtime';
import {
  LegacyDestinationReviewRequiredError,
  type HistoryClearReview,
  type HistoryEditReview,
} from '../../core/ledger/ledger';
import { exportLegacyHistoryRecovery } from '../../core/backup';
import { get, onLocalChange } from '../../core/storage';
import {
  matchesHistory,
  type HistoryFilters,
  type HistoryStatus,
} from '../../core/history-filters';
import {
  canEditLocalMetadata,
  clearHistory,
  continueItems,
  correctHistoryEntry,
  correctLocalMetadata,
  deleteHistoryEntry,
  hasQueuedEpisodeMapping,
  HistoryEditChanged,
  newestFirst,
  reviewHistoryEdit,
  previewHistoryClear,
} from '../../core/history';
import { hasUncertainDelivery, isCancelledEvent, retryEvent } from '../../core/queue';
import { connectorLabel } from '../../ui/connector-groups';
import { thumbGradient } from '../../ui/cover-tint';
import {
  deliveryHelp,
  eventDisplayTitle,
  formatDuration,
  resumeSource,
  formatRelativeTime,
  kindLabel,
  mediaLabel,
  localRecordStatus,
} from '../../ui/format';
import type { MediaKind, ScrobbleEvent } from '../../types';

const PAGE_SIZE = 50;

let all = $state<ScrobbleEvent[]>([]);
let unfinished = $state<ScrobbleEvent[]>([]);
let showContinue = $state(false);
const indexed = usesLedger();
let total = $state(0);
let more = $state(false);
let cursors: Array<[number, string] | undefined> = [undefined];
let query = $state('');
let appliedQuery = $state('');
let sinceDate = $state('');
let untilDate = $state('');
let kindFilter = $state<MediaKind | ''>('');
let sourceFilter = $state('');
let appliedSource = $state('');
let statusFilter = $state<HistoryStatus | ''>('');
let page = $state(0);
let readState = $state<'loading' | 'ready' | 'error'>('loading');
let canRecoverLegacy = $state(false);
let recoveringLegacy = $state(false);
let recoveryNotice = $state('');
let recoveryError = $state('');
let historyHeading = $state<HTMLHeadingElement>();
let titleSearch = $state<HTMLInputElement>();
let confirmingClear = $state(false);
let clearReview = $state<HistoryClearReview>();
let clearLoading = $state(false);
let clearBusy = $state(false);
let clearNotice = $state('');
let deleteNotice = $state('');
let clearTrigger = $state<HTMLButtonElement>();
let clearCancel = $state<HTMLButtonElement>();
let clearVersion = 0;
let actionError = $state<string | null>(null);
let manualEdit = $state<ScrobbleEvent | 'new' | null>(null);
let manualNotice = $state('');
let manualSwitchNotice = $state('');
let manualForm = $state<ReturnType<typeof ManualHistoryForm>>();
let manualTrigger = $state<HTMLButtonElement>();
let manualEditorOpener: HTMLButtonElement | undefined;
let manualUndo = $state<ManualHistoryUndo>();
let undoButton = $state<HTMLButtonElement>();
let undoTimer: ReturnType<typeof setTimeout> | undefined;

function dismissManualUndo() {
  const returnFocus = !disposed && document.activeElement === undoButton;
  manualUndo = undefined;
  if (undoTimer !== undefined) clearTimeout(undoTimer);
  undoTimer = undefined;
  if (returnFocus) void tick().then(() => manualTrigger?.focus());
}

async function restoreManual() {
  const receipt = manualUndo;
  if (!receipt) return;
  dismissManualUndo();
  try {
    if (!(await undoManualHistoryDeletion(receipt))) {
      manualNotice = 'Undo expired or History changed. The entry was not restored.';
      return;
    }
    manualNotice = 'Manual entry restored locally.';
    await refresh();
  } catch {
    actionError = 'Unable to restore this manual entry.';
  }
}

function openManual(edit: ScrobbleEvent | 'new', opener: HTMLButtonElement) {
  if (manualEdit !== null) {
    // Replacing the keyed form discards unsaved input and could redirect a Save callback.
    const sameEditor =
      edit === 'new' ? manualEdit === 'new' : manualEdit !== 'new' && manualEdit.id === edit.id;
    if (!sameEditor)
      manualSwitchNotice = 'Finish or cancel the open manual entry before switching.';
    manualForm?.focusEditor();
    return;
  }
  manualNotice = '';
  manualSwitchNotice = '';
  manualEditorOpener = opener;
  manualEdit = edit;
}

async function closeManual(saved: boolean) {
  const existing = manualEdit !== 'new';
  const opener = manualEditorOpener;
  manualEditorOpener = undefined;
  manualEdit = null;
  manualSwitchNotice = '';
  if (saved) {
    manualNotice = existing ? 'Manual entry updated locally.' : 'Manual entry saved locally.';
    await refresh();
  }
  await tick();
  if (disposed || manualEdit !== null || document.activeElement !== document.body) return;
  // An edit can move outside the active filters or page after it is saved. When its
  // button is no longer in the results, let the user continue from the current search.
  const fallback = existing ? (titleSearch ?? historyHeading) : manualTrigger;
  (opener?.isConnected ? opener : fallback)?.focus();
}
let refreshVersion = 0;
let disposed = false;

let editingId = $state<string | null>(null);
let reviewId = $state<string | null>(null);
let retryReviewId = $state<string | null>(null);
let editSeason = $state<number | undefined>();
let editEpisode = $state<number | undefined>();
let editChapter = $state<number | undefined>();
let metadataId = $state<string | null>(null);
let editTitle = $state('');
let editKind = $state<MediaKind>('movie');
let editReview = $state<HistoryEditReview>();
let editLoading = $state(false);
let editSaving = $state(false);
let editNeedsReview = $state(false);
let editNotice = $state('');
let editVersion = 0;
const mediaKinds: MediaKind[] = ['movie', 'show', 'anime', 'manga', 'novel'];

function closeEdit() {
  editVersion++;
  editReview = undefined;
  editLoading = false;
  editNeedsReview = false;
  editNotice = '';
  actionError = null;
  editingId = null;
  metadataId = null;
}

function conflict(message: string) {
  editReview = undefined;
  editNeedsReview = true;
  editNotice = '';
  actionError = message;
}

async function readEdit(id: string, shown?: ScrobbleEvent) {
  const request = ++editVersion;
  const displayed = shown && JSON.stringify(shown);
  editReview = undefined;
  editLoading = true;
  editNeedsReview = false;
  editNotice = '';
  actionError = null;
  try {
    const latest = await reviewHistoryEdit(id);
    if (disposed || request !== editVersion) return;
    if (!latest) {
      conflict('This History entry could not be reviewed. Your draft was not saved.');
      return;
    }
    if (displayed && JSON.stringify(latest.entry) !== displayed) {
      conflict('History or delivery changed. Nothing was saved. Your draft is still here.');
      return;
    }
    editReview = latest;
    if (!shown) {
      const state = latest.entry.state;
      const current =
        metadataId === id
          ? 'Current title: ' +
            eventDisplayTitle(latest.entry) +
            ' · ' +
            kindLabel(state.kind) +
            '.'
          : [
              state.season !== undefined ? 'Season ' + state.season : '',
              state.episode !== undefined ? 'Episode ' + state.episode : '',
              state.chapter !== undefined ? 'Chapter ' + state.chapter : '',
            ]
              .filter(Boolean)
              .join(' · ');
      editNotice =
        (current ? current + ' ' : '') +
        'Status: ' +
        statusText(latest.entry) +
        '. Your draft is unchanged. Review it and press Save again to apply it.';
    }
  } catch {
    if (!disposed && request === editVersion)
      conflict('Could not read the current History entry. Your draft was not saved.');
  } finally {
    if (!disposed && request === editVersion) editLoading = false;
  }
}

function startEdit(entry: ScrobbleEvent) {
  if (editSaving) return;
  closeEdit();
  editingId = entry.id;
  editSeason = entry.state.season;
  editEpisode = entry.state.episode;
  editChapter = entry.state.chapter;
  void readEdit(entry.id, entry);
}

function startMetadataEdit(entry: ScrobbleEvent) {
  if (editSaving) return;
  closeEdit();
  metadataId = entry.id;
  editTitle = eventDisplayTitle(entry);
  editKind = entry.state.kind;
  void readEdit(entry.id, entry);
}

async function saveHistoryDraft(id: string, metadata: boolean) {
  const reviewed = editReview;
  if (editSaving || !reviewed || reviewed.entry.id !== id) return;
  const expected = editVersion;
  actionError = null;
  editSaving = true;
  try {
    const saved = metadata
      ? await correctLocalMetadata(id, { title: editTitle, kind: editKind }, reviewed)
      : await correctHistoryEntry(
          id,
          { season: editSeason, episode: editEpisode, chapter: editChapter },
          reviewed,
        );
    if (disposed || expected !== editVersion) return;
    if (!saved) {
      actionError = metadata
        ? 'Only local, completed records can change title or media type.'
        : 'This occurrence cannot be edited, or the new numbers are not valid for its queued destinations.';
      return;
    }
    closeEdit();
    await refresh();
  } catch (cause) {
    if (disposed || expected !== editVersion) return;
    if (cause instanceof HistoryEditChanged)
      conflict('History or delivery changed. Nothing was saved. Your draft is still here.');
    else actionError = 'Unable to save this History edit.';
  } finally {
    editSaving = false;
  }
}

// Typing fires a ledger query per keystroke on the indexed path; collapse the
// burst into one filter application after the user stops typing.
function applyTextFilters() {
  appliedQuery = query;
  appliedSource = sourceFilter;
}

const applySearch = debounce(() => {
  applyTextFilters();
  resetPage();
}, 250);

function scheduleSearch() {
  // Hide obsolete result controls as soon as the input changes. A queued or
  // already running read must not publish old results during the debounce.
  refreshVersion++;
  readState = 'loading';
  applySearch();
}

const filters = $derived<HistoryFilters>({
  query: appliedQuery,
  since: sinceDate ? new Date(sinceDate + 'T00:00:00').getTime() : undefined,
  until: untilDate ? new Date(untilDate + 'T23:59:59.999').getTime() : undefined,
  sinceDay: sinceDate || undefined,
  untilDay: untilDate || undefined,
  kind: kindFilter,
  source: appliedSource,
  status: statusFilter,
});

// Newest first: the thing you just watched is the thing you are looking for.
const filtered = $derived(
  indexed ? all : newestFirst(all.filter((row) => matchesHistory(row, filters))),
);
const pageCount = $derived(
  indexed
    ? Math.max(1, Math.ceil(total / PAGE_SIZE))
    : Math.max(1, Math.ceil(filtered.length / PAGE_SIZE)),
);
// Only the visible slice is rendered, so a few thousand entries never stall the DOM.
const shown = $derived(indexed ? all : filtered.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE));

const readStatus = $derived(
  readState === 'loading'
    ? 'Loading History…'
    : readState === 'error'
      ? ''
      : indexed
        ? `${shown.length} on page · ${total} total`
        : `${filtered.length}${hasFilters() ? ` of ${all.length}` : ''} entries`,
);

async function refresh(navigation = false) {
  if (disposed || applySearch.pending) return;
  const version = ++refreshVersion;
  if (navigation || readState !== 'ready') readState = 'loading';
  try {
    if (indexed) {
      // Event handlers run before Svelte's value binding. Snapshot the completed
      // input and its corresponding cursor together, not after opening the ledger.
      await tick();
      if (disposed || version !== refreshVersion) return;
      const requestedPage = page;
      const cursor = cursors[requestedPage];
      const requestedFilters = filters;
      const ledger = await applicationLedger();
      if (disposed || version !== refreshVersion) return;
      const [rows, count, recent] = await Promise.all([
        ledger.historyPage(PAGE_SIZE + 1, cursor, requestedFilters),
        ledger.historyCount(),
        ledger.historyPage(200),
      ]);
      if (disposed || version !== refreshVersion) return;
      if (!rows.length && requestedPage > 0) {
        page = 0;
        cursors = [undefined];
        await refresh(true);
        return;
      }
      all = rows.slice(0, PAGE_SIZE);
      unfinished = continueItems(recent);
      total = count;
      more = rows.length > PAGE_SIZE;
    } else {
      const rows = (await get('history')) ?? [];
      if (disposed || version !== refreshVersion) return;
      all = rows;
      unfinished = continueItems(rows);
      page = Math.min(page, pageCount - 1);
    }
    canRecoverLegacy = false;
    readState = 'ready';
  } catch (cause) {
    if (!disposed && version === refreshVersion) {
      canRecoverLegacy = cause instanceof LegacyDestinationReviewRequiredError;
      readState = 'error';
    }
  }
}

async function downloadLegacyRecovery() {
  if (disposed || recoveringLegacy || !canRecoverLegacy || readState !== 'error') return;
  const version = refreshVersion;
  recoveringLegacy = true;
  recoveryNotice = '';
  recoveryError = '';
  try {
    const backup = await exportLegacyHistoryRecovery();
    if (disposed || version !== refreshVersion) return;
    const blob = new Blob([JSON.stringify(backup)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'omniscrobbler-legacy-history-recovery.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    recoveryNotice =
      `Prepared a local recovery file with ${backup.store.history.length} History entries. ` +
      `Skipped malformed records: ${backup.skippedRecords}. The original profile was not changed.`;
  } catch (cause) {
    if (!disposed && version === refreshVersion)
      recoveryError =
        cause instanceof Error ? cause.message : 'The legacy recovery file could not be prepared.';
  } finally {
    recoveringLegacy = false;
  }
}

function retryHistory() {
  historyHeading?.focus();
  void refresh(true);
}

async function retryOne(id: string) {
  const event = all.find((entry) => entry.id === id);
  const uncertain = event && hasUncertainDelivery(event);
  if (indexed && uncertain) {
    actionError = 'Use Accounts → Uncertain delivery triage to select the exact receipt.';
    return;
  }
  if (
    uncertain &&
    !window.confirm(
      'Delivery may already have succeeded. Retrying can duplicate it. Check the destination first. Retry anyway?',
    )
  )
    return;
  if (!(await retryEvent(id, { acknowledgeUncertain: uncertain === true }))) return;
  // A manual retry should deliver now, not on the next alarm.
  await browser.runtime.sendMessage({ type: 'sync-now' }).catch(() => {});
  await refresh();
}

async function removeOne(entry: ScrobbleEvent) {
  actionError = null;
  clearNotice = '';
  deleteNotice = '';
  manualNotice = '';
  dismissManualUndo();
  try {
    if (indexed && isManualHistoryRecord(entry)) {
      const receipt = await deleteManualHistory(entry);
      if (!receipt) {
        actionError = 'This manual entry changed or was already deleted.';
        await refresh();
        return;
      }
      if (disposed) return;
      const remaining = MANUAL_HISTORY_UNDO_MS - (Date.now() - receipt.removedAt);
      manualNotice = 'Manual entry deleted.';
      if (remaining > 0 && remaining <= MANUAL_HISTORY_UNDO_MS) {
        manualUndo = receipt;
        undoTimer = setTimeout(dismissManualUndo, remaining);
      }
    } else if (indexed) {
      const result = await (await applicationLedger()).deleteReviewed(entry);
      if (disposed) return;
      if (result === 'in-flight') {
        actionError =
          'A delivery for this entry is still in progress. Nothing was deleted. Wait for it to finish or recover.';
        return;
      }
      if (result === 'changed') {
        actionError = 'This entry changed. Review it before deleting.';
        await refresh();
        return;
      }
      deleteNotice = 'History entry deleted from this browser.';
      // Move away from the deleted button before a storage-change refresh can remove it.
      historyHeading?.focus();
    } else {
      await deleteHistoryEntry(entry.id);
    }
    await refresh();
    if (manualUndo) {
      await tick();
      undoButton?.focus();
    }
  } catch {
    actionError = 'Unable to delete this occurrence.';
  }
}

async function reviewClear() {
  if (confirmingClear || clearBusy) return;
  const version = ++clearVersion;
  confirmingClear = true;
  clearReview = undefined;
  clearNotice = '';
  deleteNotice = '';
  actionError = null;
  clearLoading = indexed;
  await tick();
  if (version !== clearVersion) return;
  // Start on the least destructive action. This is an inline confirmation, not a modal.
  clearCancel?.focus();
  if (!indexed) return;
  try {
    const snapshot = await previewHistoryClear();
    if (version === clearVersion) clearReview = snapshot;
  } catch {
    if (version === clearVersion)
      actionError = 'Could not review History and delivery records. Nothing was deleted.';
  } finally {
    if (version === clearVersion) clearLoading = false;
  }
}

function closeClear() {
  clearVersion++;
  confirmingClear = false;
  clearLoading = false;
  clearReview = undefined;
  if (!disposed) void tick().then(() => clearTrigger?.focus());
}

async function removeAll() {
  const reviewed = clearReview;
  if (
    !confirmingClear ||
    clearBusy ||
    clearLoading ||
    (indexed && (!reviewed || reviewed.inFlight || reviewed.eventCount < 1))
  )
    return;
  clearBusy = true;
  actionError = null;
  try {
    const removed = await clearHistory(reviewed);
    closeClear();
    if (!removed) {
      actionError =
        'History or delivery changed. Nothing was deleted. Review the current scope again.';
      await refresh();
      return;
    }
    manualNotice = '';
    dismissManualUndo();
    page = 0;
    cursors = [undefined];
    clearNotice = reviewed
      ? 'Deleted ' + reviewed.eventCount + ' History entries from this browser.'
      : 'Cleared local History.';
    await refresh();
    await tick();
    manualTrigger?.focus();
  } catch {
    closeClear();
    actionError = 'Could not clear History safely. Review again before retrying.';
  } finally {
    clearBusy = false;
  }
}

function statusClass(entry: ScrobbleEvent): string {
  if (entry.status === 'sent') return 'ok';
  if (entry.status === 'failed') return isCancelledEvent(entry) ? 'void' : 'danger';
  if (entry.status === 'queued' || entry.status === 'needs-confirmation') return 'warn';
  return '';
}

function statusText(entry: ScrobbleEvent): string {
  if (entry.status === 'failed' && isCancelledEvent(entry)) return 'Void';
  if (hasUncertainDelivery(entry)) return 'Uncertain';
  return localRecordStatus(entry);
}

function hasFilters(): boolean {
  return Boolean(
    query.trim() || sinceDate || untilDate || kindFilter || sourceFilter.trim() || statusFilter,
  );
}

function resetPage() {
  // Discrete filters apply immediately, together with any just-typed text.
  if (applySearch.pending) {
    applySearch.cancel();
    applyTextFilters();
  }
  page = 0;
  cursors = [undefined];
  if (indexed || readState !== 'ready') void refresh(true);
}
function nextPage() {
  if (readState !== 'ready') return;
  if (indexed) {
    const last = all.at(-1);
    if (!last || !more) return;
    cursors[page + 1] = [last.createdAt, last.id];
    page++;
    historyHeading?.focus();
    void refresh(true);
  } else page++;
}
function prevPage() {
  if (page === 0 || readState !== 'ready') return;
  page--;
  if (indexed) {
    historyHeading?.focus();
    void refresh(true);
  }
}
function clearFilters() {
  applySearch.cancel();
  appliedQuery = '';
  appliedSource = '';
  query = '';
  sinceDate = '';
  untilDate = '';
  kindFilter = '';
  sourceFilter = '';
  statusFilter = '';
  resetPage();
  titleSearch?.focus();
}

onMount(() => {
  void refresh();
  // Synchronous return so Svelte removes the listener when the tab switcher unmounts this.
  const unsubscribe = onLocalChange(
    () => void refresh(),
    (key) => key === 'history',
  );
  return () => {
    disposed = true;
    refreshVersion++;
    clearVersion++;
    dismissManualUndo();
    applySearch.cancel();
    unsubscribe();
  };
});
</script>

<section class="card">
  <div class="split">
    <h2 tabindex="-1" bind:this={historyHeading}>History</h2>
    <span class="muted" role="status" aria-atomic="true">{readStatus}</span>
  </div>

  {#if actionError}
    <p class="alert" role="alert">{actionError}</p>
  {/if}
  {#if clearNotice || deleteNotice}<p class="muted" role="status">
      {clearNotice || deleteNotice}
    </p>{/if}
  {#if indexed}
    <button
      class="ghost"
      bind:this={manualTrigger}
      aria-expanded={manualEdit === 'new'}
      aria-controls={manualEdit === 'new' ? 'manual-history-editor' : undefined}
      onclick={(event) => openManual('new', event.currentTarget)}>Add manual entry</button
    >
    {#if manualEdit}
      {#if manualSwitchNotice}<p class="muted" role="status">{manualSwitchNotice}</p>{/if}
      {#key manualEdit === 'new' ? manualEdit : manualEdit.id}
        <ManualHistoryForm
          bind:this={manualForm}
          entry={manualEdit === 'new' ? undefined : manualEdit}
          onDone={() => void closeManual(true)}
          onCancel={() => void closeManual(false)}
        />
      {/key}
    {/if}
    {#if manualNotice}<p class="muted" role="status">{manualNotice}</p>{/if}
    {#if manualUndo}
      <div class="manual-undo">
        <button class="ghost" bind:this={undoButton} onclick={() => void restoreManual()}
          >Undo manual deletion</button
        >
        <button class="ghost" onclick={dismissManualUndo}>Dismiss undo</button>
      </div>
    {/if}
  {/if}
  <p class="alert">
    Deleting stops queued delivery, but cannot undo a request already sent or in progress. Edits to
    delivered records change local history only.
  </p>

  {#if readState === 'ready' && unfinished.length}
    <details bind:open={showContinue} class="continue">
      <summary>Continue watching and reading ({unfinished.length})</summary>
      <p class="muted">
        Recent unfinished items. YouTube, Vimeo and Twitch VOD links include a saved timestamp;
        other sources reopen the page.
      </p>
      <div class="continue-grid">
        {#each unfinished as row (row.id)}
          {#if resumeSource(row)}
            <a
              href={resumeSource(row)}
              target="_blank"
              rel="noopener noreferrer"
              class="continue-item"
            >
              <strong>{eventDisplayTitle(row)}</strong>
              <span class="muted">
                {mediaLabel(row.state) || kindLabel(row.state.kind)} ·
                {connectorLabel(row.state.connectorId, row.state.url)}
              </span>
              <span class="muted">
                {row.state.live
                  ? 'Live'
                  : row.state.position !== undefined
                    ? formatDuration(row.state.position)
                    : Math.round(row.state.progress * 100) + '%'}
              </span>
            </a>
          {/if}
        {/each}
      </div>
      <p class="muted">Up to 12 items from the latest 200 history records.</p>
    </details>
  {/if}

  <div class="filters" role="group" aria-label="History filters">
    <input
      class="filter-search"
      type="search"
      placeholder="Filter by title, author or artist…"
      aria-label="Filter history by title"
      bind:this={titleSearch}
      bind:value={query}
      oninput={scheduleSearch}
    />
    <label class="filter-field">
      <span>From</span>
      <input
        type="date"
        aria-label="Filter history from date"
        bind:value={sinceDate}
        oninput={resetPage}
      />
    </label>
    <label class="filter-field">
      <span>To</span>
      <input
        type="date"
        aria-label="Filter history to date"
        bind:value={untilDate}
        oninput={resetPage}
      />
    </label>
    <label class="filter-field">
      <span>Media type</span>
      <select aria-label="Media type" bind:value={kindFilter} onchange={resetPage}>
        <option value="">All types</option>
        {#each mediaKinds as kind (kind)}
          <option value={kind}>{kindLabel(kind)}</option>
        {/each}
      </select>
    </label>
    <label class="filter-field">
      <span>Status</span>
      <select aria-label="Status" bind:value={statusFilter} onchange={resetPage}>
        <option value="">All statuses</option>
        <option value="started">Started</option>
        <option value="completed">Completed locally</option>
        <option value="manual">Manual entries</option>
        <option value="review">Needs review</option>
        <option value="queued">Queued</option>
        <option value="sent">Sent</option>
        <option value="failed">Failed</option>
        <option value="void">Cancelled</option>
      </select>
    </label>
    <input
      class="filter-search"
      type="search"
      placeholder="Source hostname or connector…"
      aria-label="Filter history by source"
      bind:value={sourceFilter}
      oninput={scheduleSearch}
    />
    {#if hasFilters()}
      <button class="ghost filter-clear" onclick={clearFilters}>Clear filters</button>
    {/if}
  </div>

  {#if readState === 'error'}
    <p class="alert" role="alert">Could not load History. Your entries have not been changed.</p>
    <button class="ghost" onclick={retryHistory} disabled={recoveringLegacy}
      >Retry loading History</button
    >
    {#if canRecoverLegacy}
      <p>
        The upgrade paused because some older queue entries did not have confirmed destinations.
        Download a History-only recovery file. It does not carry unsent deliveries, accounts or
        settings. Verify the file in a separate profile before changing this one.
      </p>
      <button class="ghost" onclick={downloadLegacyRecovery} disabled={recoveringLegacy}>
        Download legacy History recovery file
      </button>
      {#if recoveryNotice}<p role="status">{recoveryNotice}</p>{/if}
      {#if recoveryError}<p class="alert" role="alert">{recoveryError}</p>{/if}
    {/if}
  {:else if readState === 'ready' && filtered.length === 0}
    <p class="empty" role="status">
      {hasFilters() ? 'Nothing matches that filter.' : 'No scrobbles yet.'}
    </p>
  {:else if readState === 'ready'}
    <ul>
      {#each shown as entry (entry.id)}
        <li>
          <span
            class="hy-thumb"
            style="background: {thumbGradient(entry.state.kind, entry.state.rawTitle)};"
            aria-hidden="true"
          ></span>
          <span class="main">
            <span class="title" title={entry.state.rawTitle}>{eventDisplayTitle(entry)}</span>
            <span class="muted">
              {#if entry.state.creator}{entry.state.creator} ·{/if}
              {#if mediaLabel(entry.state)}{mediaLabel(entry.state)} ·
              {/if}
              {#if isManualHistoryRecord(entry) && entry.manualDate}
                Manual entry · <time datetime={entry.manualDate}>{entry.manualDate}</time>
              {:else}
                {connectorLabel(entry.state.connectorId, entry.state.url)} ·
                {formatRelativeTime(entry.createdAt)}
              {/if}
            </span>
            {#if entry.startedOnly && !isCancelledEvent(entry)}
              <span class="muted">
                Last position: {entry.state.position !== undefined
                  ? formatDuration(entry.state.position)
                  : Math.round(entry.state.progress * 100) + '%'}
              </span>
              {#if resumeSource(entry)}
                <a href={resumeSource(entry)} target="_blank" rel="noopener noreferrer">
                  Resume / open source
                </a>
              {/if}
            {/if}
            {#if entry.lastError && !isCancelledEvent(entry)}
              <span class="muted error inline" title={entry.lastError}>
                {deliveryHelp(entry.lastError)}
              </span>
            {/if}
          </span>
          {#snippet editReviewControls()}
            {#if editLoading}<span role="status">Reviewing saved History…</span>{/if}
            {#if editNeedsReview}
              <button
                type="button"
                class="ghost"
                disabled={editSaving}
                onclick={() => void readEdit(entry.id)}>Review current entry</button
              >
            {/if}
            {#if editNotice}<span role="status">{editNotice}</span>{/if}
          {/snippet}
          {#if metadataId === entry.id}
            <div class="edit-inputs metadata-editor">
              <input aria-label="Corrected title" bind:value={editTitle} maxlength="500" />
              <select aria-label="Corrected media type" bind:value={editKind}>
                {#each mediaKinds as kind (kind)}
                  <option value={kind}>{kindLabel(kind)}</option>
                {/each}
              </select>
              <button
                class="primary"
                disabled={editLoading || editSaving || !editReview}
                onclick={() => void saveHistoryDraft(entry.id, true)}>Save locally</button
              >
              <button class="ghost" disabled={editSaving} onclick={closeEdit}>Cancel</button>
              {@render editReviewControls()}
            </div>
          {:else if editingId === entry.id}
            <span class="edit-inputs">
              {#if entry.state.kind === 'manga' || entry.state.kind === 'novel'}
                <label class="edit-field">
                  Ch:
                  <input
                    type="number"
                    step="any"
                    bind:value={editChapter}
                    aria-label="Edit chapter"
                  />
                </label>
              {:else}
                <label class="edit-field">
                  S:
                  <input type="number" min="0" bind:value={editSeason} aria-label="Edit season" />
                </label>
                <label class="edit-field">
                  Ep:
                  <input type="number" min="0" bind:value={editEpisode} aria-label="Edit episode" />
                </label>
              {/if}
              <button
                class="primary save-btn"
                disabled={editLoading || editSaving || !editReview}
                onclick={() => void saveHistoryDraft(entry.id, false)}>Save</button
              >
              <button class="ghost cancel-btn" disabled={editSaving} onclick={closeEdit}
                >Cancel</button
              >
              {@render editReviewControls()}
            </span>
          {:else}
            <span class="badge {statusClass(entry)}">{statusText(entry)}</span>
            {#if entry.corrected}
              <span class="muted">Edited</span>
            {/if}
            {#if indexed && entry.status === 'needs-confirmation' && requiresUnitReview(entry.lastError)}
              <button
                class="ghost"
                aria-label="Review episode delivery for {entry.state.rawTitle}"
                aria-expanded={reviewId === entry.id}
                onclick={() => (reviewId = reviewId === entry.id ? null : entry.id)}
                >{reviewId === entry.id
                  ? 'Hide delivery preview'
                  : 'Review episode delivery'}</button
              >
            {/if}
            {#if indexed && !isCancelledEvent(entry) && (retryReviewId === entry.id || ((entry.status === 'failed' || entry.status === 'queued') && Object.values(entry.delivered).some((state) => state === 'failed' || state === 'uncertain')))}
              <button
                class="ghost retry-btn"
                aria-label="Review delivery retries for {entry.state.rawTitle}"
                aria-expanded={retryReviewId === entry.id}
                onclick={() => (retryReviewId = retryReviewId === entry.id ? null : entry.id)}
                >{retryReviewId === entry.id
                  ? 'Hide delivery retry review'
                  : 'Review delivery retries'}</button
              >
            {:else if !indexed && entry.status === 'failed' && !isCancelledEvent(entry)}
              <button
                class="ghost retry-btn"
                aria-label="Retry delivery for {entry.state.rawTitle}"
                onclick={() => retryOne(entry.id)}
              >
                Retry
              </button>
            {/if}
            {#if canEditLocalMetadata(entry)}
              <button class="ghost" onclick={() => startMetadataEdit(entry)}>Edit title/type</button
              >
            {/if}
            {#if indexed && isManualHistoryRecord(entry)}
              <button
                class="ghost"
                aria-label="Edit manual entry for {entry.state.rawTitle}"
                aria-expanded={manualEdit !== 'new' && manualEdit?.id === entry.id}
                aria-controls={manualEdit !== 'new' && manualEdit?.id === entry.id
                  ? 'manual-history-editor'
                  : undefined}
                onclick={(event) => openManual(entry, event.currentTarget)}
                >Edit manual entry</button
              >
            {:else if hasQueuedEpisodeMapping(entry)}
              <span class="muted">Destination episode numbers are fixed while queued.</span>
            {:else if !entry.startedOnly}
              <button
                class="ghost edit-btn"
                aria-label="Edit position for {entry.state.rawTitle}"
                onclick={() => startEdit(entry)}
              >
                Edit
              </button>
            {/if}
            <button
              class="ghost icon-btn"
              aria-label="Delete {entry.state.rawTitle}"
              onclick={() => removeOne(entry)}
            >
              <svg viewBox="0 0 14 14" aria-hidden="true">
                <path
                  d="M2 3h10M5 3V2a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v1m2 0v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V3m2 2v5m3-5v5"
                  stroke="currentColor"
                  stroke-width="1.4"
                  stroke-linecap="round"
                  fill="none"
                />
              </svg>
            </button>
          {/if}
          {#if retryReviewId === entry.id}
            <HistoryRetryReview id={entry.id} />
          {/if}
          {#if reviewId === entry.id}
            <div class="episode-review-row">
              <EpisodeReviewPreview {entry} />
              <a href="?open=episode-numbering#preferences">Open episode rules</a>
              <p class="muted">
                Confirm the title and queue from the extension popup after reviewing the numbers.
              </p>
            </div>
          {/if}
        </li>
      {/each}
    </ul>

    {#if indexed ? page > 0 || more : pageCount > 1}
      <nav class="pager">
        <button disabled={page === 0} onclick={prevPage}>Prev</button>
        <span class="muted">page {page + 1}{indexed ? '' : ` of ${pageCount}`}</span>
        <button disabled={indexed ? !more : page >= pageCount - 1} onclick={nextPage}>Next</button>
      </nav>
    {/if}
  {/if}

  {#if confirmingClear || (readState === 'ready' && (indexed ? total > 0 : all.length > 0))}
    <div class="danger-zone">
      {#if confirmingClear}
        <section class="clear-review" aria-label="Confirm clearing History">
          {#if clearLoading}
            <p role="status">Checking what would be deleted…</p>
          {:else if clearReview}
            <p>
              Delete all {clearReview.eventCount} History entries in this browser, including entries hidden
              by filters? This cannot be undone.
            </p>
            <p class="muted">
              {clearReview.queueCount}
              {clearReview.queueCount === 1 ? 'pending delivery' : 'delivery jobs'} ·
              {clearReview.receiptCount}
              {clearReview.receiptCount === 1 ? 'current receipt' : 'current receipts'}. This
              removes local History and delivery records, not activity already saved by a service.
            </p>
            {#if clearReview.inFlight}
              <p role="status">
                Wait for in-progress deliveries to finish or recover before clearing History.
              </p>
            {/if}
          {:else if !indexed}
            <p>Delete all {all.length} local entries? This cannot be undone.</p>
          {/if}
          <button class="ghost" bind:this={clearCancel} onclick={closeClear} disabled={clearBusy}
            >Cancel</button
          >
          <button
            class="danger"
            onclick={removeAll}
            disabled={clearBusy ||
              clearLoading ||
              (indexed && (!clearReview || clearReview.inFlight > 0 || clearReview.eventCount < 1))}
            >Yes, delete all</button
          >
        </section>
      {:else}
        <button class="danger" bind:this={clearTrigger} onclick={reviewClear}>Delete all…</button>
      {/if}
    </div>
  {/if}
</section>

<NetflixImport />
<YouTubeImport />
<PrimeVideoImport />

<style>
.manual-undo {
  display: flex;
  gap: 0.35rem;
  flex-wrap: wrap;
}

.episode-review-row {
  flex: 1 0 100%;
  min-width: 0;
}
.continue {
  margin-bottom: 1rem;
}
.continue-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: 0.5rem;
}
.continue-item {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  padding: 0.75rem;
  border: 1px solid var(--border);
  border-radius: 8px;
  overflow-wrap: anywhere;
}

p {
  margin: 0.4rem 0;
}

.filters {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 0.5rem;
  align-items: end;
  margin: 0.2rem 0 0.65rem;
}

.filter-search,
.filter-clear {
  grid-column: 1 / -1;
}

.filter-clear {
  justify-self: start;
}

.filter-field {
  display: grid;
  gap: 0.2rem;
  min-width: 0;
  font-size: 0.85rem;
  color: var(--muted);
}

.filter-field input[type='date'] {
  font: inherit;
  width: 100%;
  min-width: 0;
  max-width: 100%;
  color: var(--text);
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  padding: 0.32rem 0.5rem;
}

@media (max-width: 680px) {
  .filters {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 344px) {
  .filters {
    grid-template-columns: minmax(0, 1fr);
  }
}

ul {
  list-style: none;
  padding: 0;
  margin: 0;
  display: flex;
  flex-direction: column;
}

li {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  flex-wrap: wrap;
  padding: 0.35rem 0;
  border-top: 1px solid var(--border);
}

.metadata-editor {
  flex-basis: 100%;
  flex-wrap: wrap;
}

.metadata-editor input {
  min-width: 0;
  flex: 1;
}

.main {
  display: flex;
  flex-direction: column;
  min-width: 0;
  flex: 1;
}

.hy-thumb {
  flex: none;
  width: 36px;
  height: 36px;
  border-radius: 8px;
  border: 1px solid rgba(255, 255, 255, 0.1);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.12);
}

.title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.badge.void {
  color: var(--muted);
  background: var(--surface-2);
}

.inline {
  display: block;
  max-width: 36rem;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

@media (max-width: 560px) {
  li {
    align-items: flex-start;
  }

  /* The thumbnail and identity occupy their own line. No action can squeeze the
     title down to a few characters when the window is narrow or zoomed. */
  .main {
    flex: 1 1 calc(100% - 44px);
    overflow-wrap: anywhere;
  }

  .title,
  .inline {
    white-space: normal;
  }

  .edit-inputs {
    flex-wrap: wrap;
    min-width: 0;
  }
}

.error {
  color: var(--danger);
}

.icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  padding: 0;
}

.icon-btn svg {
  width: 14px;
  height: 14px;
  display: block;
}

.retry-btn,
.edit-btn {
  font-size: 0.8rem;
  padding: 0.2rem 0.5rem;
  color: var(--accent);
}

.edit-inputs {
  display: flex;
  align-items: center;
  gap: 0.35rem;
}

.edit-field {
  display: flex;
  align-items: center;
  gap: 0.2rem;
  font-size: 0.8rem;
  color: var(--muted);
}

.edit-field input {
  width: 45px;
  font-size: 0.8rem;
  padding: 0.15rem 0.3rem;
}

.save-btn,
.cancel-btn {
  font-size: 0.75rem;
  padding: 0.15rem 0.4rem;
}

.pager {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  margin-top: 0.75rem;
}

.clear-review p {
  margin: 0 0 0.45rem;
}

.danger-zone {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  flex-wrap: wrap;
  margin-top: 1rem;
  padding-top: 0.75rem;
  border-top: 1px solid var(--border);
}
</style>
