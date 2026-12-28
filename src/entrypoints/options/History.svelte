<script lang="ts">
import { browser } from 'wxt/browser';
import NetflixImport from './NetflixImport.svelte';
import PrimeVideoImport from './PrimeVideoImport.svelte';
import YouTubeImport from './YouTubeImport.svelte';
import { onMount } from 'svelte';
import { debounce } from '../../core/debounce';
import { applicationLedger, usesLedger } from '../../core/ledger/runtime';
import { get, onLocalChange, update } from '../../core/storage';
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
  newestFirst,
} from '../../core/history';
import { hasUncertainDelivery, isCancelledEvent, retryEvent } from '../../core/queue';
import { connectorLabel } from '../../ui/connector-groups';
import MediaThumb from '../../ui/MediaThumb.svelte';
import SiteArt from '../../ui/SiteArt.svelte';
import { groupByDay, historySummary } from '../../ui/history-view';
import { webArtwork } from '../../ui/site-art';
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
/** The newest records, for the summary tiles; the whole list when the ledger is not indexed. */
let recentRows = $state<ScrobbleEvent[]>([]);
/** undefined until the user answers the artwork offer; remote images load only when true. */
let artwork = $state<boolean | undefined>();
let settingsLoaded = $state(false);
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
let confirmingClear = $state(false);
let actionError = $state<string | null>(null);
let loadError = $state<string | null>(null);
let refreshVersion = 0;
let disposed = false;

let editingId = $state<string | null>(null);
let editSeason = $state<number | undefined>();
let editEpisode = $state<number | undefined>();
let editChapter = $state<number | undefined>();
let metadataId = $state<string | null>(null);
let editTitle = $state('');
let editKind = $state<MediaKind>('movie');
const mediaKinds: MediaKind[] = ['movie', 'show', 'anime', 'manga', 'novel'];

function startEdit(entry: ScrobbleEvent) {
  metadataId = null;
  editingId = entry.id;
  editSeason = entry.state.season;
  editEpisode = entry.state.episode;
  editChapter = entry.state.chapter;
}

function startMetadataEdit(entry: ScrobbleEvent) {
  editingId = null;
  metadataId = entry.id;
  editTitle = eventDisplayTitle(entry);
  editKind = entry.state.kind;
}

async function saveMetadata(id: string) {
  actionError = null;
  try {
    if (!(await correctLocalMetadata(id, { title: editTitle, kind: editKind }))) {
      actionError = 'Only local, completed records can change title or media type.';
      return;
    }
    metadataId = null;
    await refresh();
  } catch {
    actionError = 'Unable to save metadata.';
  }
}

function cancelEdit() {
  editingId = null;
}

async function saveEdit(id: string) {
  actionError = null;
  try {
    const corrected = await correctHistoryEntry(id, {
      season:
        editSeason !== undefined && !Number.isNaN(Number(editSeason))
          ? Number(editSeason)
          : undefined,
      episode:
        editEpisode !== undefined && !Number.isNaN(Number(editEpisode))
          ? Number(editEpisode)
          : undefined,
      chapter:
        editChapter !== undefined && !Number.isNaN(Number(editChapter))
          ? Number(editChapter)
          : undefined,
    });
    if (!corrected) {
      actionError = 'This occurrence is no longer editable. Refresh and try again.';
      return;
    }
    editingId = null;
    await refresh();
  } catch {
    actionError = 'Unable to save the correction.';
  }
}

// Typing fires a ledger query per keystroke on the indexed path; collapse the
// burst into one filter application after the user stops typing.
const applySearch = debounce(() => {
  if (appliedQuery === query && appliedSource === sourceFilter) return;
  appliedQuery = query;
  appliedSource = sourceFilter;
  resetPage();
}, 250);

const filters = $derived<HistoryFilters>({
  query: appliedQuery,
  since: sinceDate ? new Date(sinceDate + 'T00:00:00').getTime() : undefined,
  until: untilDate ? new Date(untilDate + 'T23:59:59.999').getTime() : undefined,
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
const days = $derived(groupByDay(shown));
const summary = $derived(historySummary(recentRows));
const web = $derived(artwork === true);

async function loadSettings() {
  try {
    const settings = await get('settings');
    if (disposed) return;
    artwork =
      settings && typeof settings === 'object' && 'webArtwork' in settings
        ? webArtwork(settings)
        : undefined;
  } finally {
    settingsLoaded = true;
  }
}

async function chooseArtwork(on: boolean) {
  const previous = artwork;
  artwork = on;
  try {
    await update('settings', (current) => ({ ...current, webArtwork: on }));
  } catch {
    artwork = previous;
    actionError = 'Unable to save the thumbnail choice.';
  }
}

async function refresh() {
  const version = ++refreshVersion;
  try {
    if (indexed) {
      const ledger = await applicationLedger();
      const [rows, count, recent] = await Promise.all([
        ledger.historyPage(PAGE_SIZE + 1, cursors[page], filters),
        ledger.historyCount(),
        ledger.historyPage(200),
      ]);
      if (disposed || version !== refreshVersion) return;
      loadError = null;
      all = rows.slice(0, PAGE_SIZE);
      unfinished = continueItems(recent);
      recentRows = recent;
      total = count;
      more = rows.length > PAGE_SIZE;
      if (!all.length && page > 0) {
        page = 0;
        cursors = [undefined];
        await refresh();
      }
      return;
    }
    const rows = (await get('history')) ?? [];
    if (disposed || version !== refreshVersion) return;
    loadError = null;
    all = rows;
    recentRows = rows;
    unfinished = continueItems(rows);
    page = Math.min(page, pageCount - 1);
  } catch {
    if (!disposed && version === refreshVersion) loadError = 'Unable to load history.';
  }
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

async function removeOne(id: string) {
  actionError = null;
  try {
    await deleteHistoryEntry(id);
    await refresh();
  } catch {
    actionError = 'Unable to delete this occurrence.';
  }
}

async function removeAll() {
  actionError = null;
  try {
    await clearHistory();
    confirmingClear = false;
    page = 0;
    await refresh();
  } catch {
    actionError = 'Unable to clear history.';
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
  page = 0;
  cursors = [undefined];
  if (indexed) void refresh();
}
function nextPage() {
  if (indexed) {
    const last = all.at(-1);
    if (!last || !more) return;
    cursors[page + 1] = [last.createdAt, last.id];
    page++;
    void refresh();
  } else page++;
}
function prevPage() {
  if (page === 0) return;
  page--;
  if (indexed) void refresh();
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
}

onMount(() => {
  void refresh();
  void loadSettings();
  const unsubscribeSettings = onLocalChange(
    () => void loadSettings(),
    (key) => key === 'settings',
  );
  // Synchronous return so Svelte removes the listener when the tab switcher unmounts this.
  const unsubscribe = onLocalChange(
    () => void refresh(),
    (key) => key === 'history',
  );
  return () => {
    disposed = true;
    refreshVersion++;
    unsubscribe();
    unsubscribeSettings();
  };
});
</script>

<section class="card history">
  <div class="split">
    <h2>History</h2>
    <span class="muted">
      {indexed
        ? `${shown.length} on page · ${total} total`
        : `${filtered.length}${hasFilters() ? ` of ${all.length}` : ''} entries`}
    </span>
  </div>

  {#if actionError || loadError}
    <p class="alert" role="alert">{actionError ?? loadError}</p>
  {/if}

  {#if settingsLoaded && artwork === undefined && recentRows.length}
    <div class="art-offer">
      <SiteArt host="www.youtube.com" size={34} />
      <p>
        <strong>Show thumbnails and site icons?</strong>
        <span class="muted">
          Video stills load from i.ytimg.com (YouTube's image server) and icons from each site's own
          address. Nothing else is sent. Change it any time in Preferences.
        </span>
      </p>
      <div class="offer-actions">
        <button class="primary" onclick={() => chooseArtwork(true)}>Show thumbnails</button>
        <button class="ghost" onclick={() => chooseArtwork(false)}>Not now</button>
      </div>
    </div>
  {/if}

  {#if recentRows.length}
    <div class="stats" title={indexed ? 'Counted from the latest 200 records.' : undefined}>
      <div class="stat"><span>Last 7 days</span><b>{summary.week}</b></div>
      <div class="stat"><span>In progress</span><b>{unfinished.length}</b></div>
      <div class="stat"><span>Waiting to send</span><b>{summary.waiting}</b></div>
      <div class="stat" class:bad={summary.failed > 0}>
        <span>Failed</span><b>{summary.failed}</b>
      </div>
    </div>
  {/if}

  {#if unfinished.length}
    <div class="sec">
      <h3>Continue watching and reading</h3>
      <span class="muted">{unfinished.length} in progress</span>
    </div>
    <div class="continue-row">
      {#each unfinished as row (row.id)}
        {#if resumeSource(row)}
          <a
            href={resumeSource(row)}
            target="_blank"
            rel="noopener noreferrer"
            class="continue-card"
          >
            <MediaThumb
              url={row.state.url}
              kind={row.state.kind}
              title={row.state.rawTitle}
              {web}
              progress={row.state.live ? undefined : row.state.progress}
              large
            />
            <span class="continue-title">{eventDisplayTitle(row)}</span>
            <span class="muted small">
              {connectorLabel(row.state.connectorId, row.state.url)} ·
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
    <p class="muted small">
      YouTube, Vimeo and Twitch VOD links resume at the saved time; other sources reopen the page.
      Up to 12 items from the latest 200 history records.
    </p>
  {/if}

  <div class="filters">
    <input
      type="search"
      placeholder="Filter by title, author or artist…"
      aria-label="Filter history by title"
      bind:value={query}
      oninput={() => applySearch()}
    />
    <label class="date-filter">
      From
      <input
        type="date"
        aria-label="Filter history from date"
        bind:value={sinceDate}
        oninput={resetPage}
      />
    </label>
    <label class="date-filter">
      To
      <input
        type="date"
        aria-label="Filter history to date"
        bind:value={untilDate}
        oninput={resetPage}
      />
    </label>
  </div>

  <div class="filters">
    <label class="date-filter">
      Media type
      <select aria-label="Media type" bind:value={kindFilter} onchange={resetPage}>
        <option value="">All types</option>
        {#each mediaKinds as kind (kind)}
          <option value={kind}>{kindLabel(kind)}</option>
        {/each}
      </select>
    </label>
    <label class="date-filter">
      Status
      <select aria-label="Status" bind:value={statusFilter} onchange={resetPage}>
        <option value="">All statuses</option>
        <option value="started">Started</option>
        <option value="completed">Completed locally</option>
        <option value="review">Needs review</option>
        <option value="queued">Queued</option>
        <option value="sent">Sent</option>
        <option value="failed">Failed</option>
        <option value="void">Cancelled</option>
      </select>
    </label>
    <input
      type="search"
      placeholder="Source hostname or connector…"
      aria-label="Filter history by source"
      bind:value={sourceFilter}
      oninput={() => applySearch()}
    />
    {#if hasFilters() && filtered.length}
      <button class="ghost" onclick={clearFilters}>Clear filters</button>
    {/if}
  </div>

  {#if filtered.length === 0}
    <p class="empty">{hasFilters() ? 'Nothing matches that filter.' : 'No scrobbles yet.'}</p>
    {#if hasFilters()}
      <button class="ghost" onclick={clearFilters}>Clear filters</button>
    {/if}
  {:else}
    {#each days as day, index (index)}
      <h3 class="day">{day.label}</h3>
      <ul class="rows">
        {#each day.rows as entry (entry.id)}
          <li>
            <MediaThumb
              url={entry.state.url}
              kind={entry.state.kind}
              title={entry.state.rawTitle}
              {web}
              progress={entry.startedOnly && !isCancelledEvent(entry)
                ? entry.state.progress
                : undefined}
            />
            <span class="main">
              <span class="title" title={entry.state.rawTitle}>{eventDisplayTitle(entry)}</span>
              <span class="muted">
                {#if entry.state.creator}{entry.state.creator} ·{/if}
                {#if mediaLabel(entry.state)}{mediaLabel(entry.state)} ·
                {/if}
                {connectorLabel(entry.state.connectorId, entry.state.url)} ·
                {formatRelativeTime(entry.createdAt)}
              </span>
              {#if entry.startedOnly && !isCancelledEvent(entry)}
                <span class="muted">
                  Last position: {entry.state.position !== undefined
                    ? formatDuration(entry.state.position)
                    : Math.round(entry.state.progress * 100) + '%'}
                </span>
                {#if resumeSource(entry)}
                  <a
                    class="resume"
                    href={resumeSource(entry)}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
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
            {#if metadataId === entry.id}
              <div class="edit-inputs metadata-editor">
                <input aria-label="Corrected title" bind:value={editTitle} maxlength="500" />
                <select aria-label="Corrected media type" bind:value={editKind}>
                  {#each mediaKinds as kind (kind)}
                    <option value={kind}>{kindLabel(kind)}</option>
                  {/each}
                </select>
                <button class="primary" onclick={() => saveMetadata(entry.id)}>Save locally</button>
                <button class="ghost" onclick={() => (metadataId = null)}>Cancel</button>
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
                    <input
                      type="number"
                      min="0"
                      bind:value={editEpisode}
                      aria-label="Edit episode"
                    />
                  </label>
                {/if}
                <button class="primary save-btn" onclick={() => saveEdit(entry.id)}>Save</button>
                <button class="ghost cancel-btn" onclick={cancelEdit}>Cancel</button>
              </span>
            {:else}
              <span class="badge {statusClass(entry)}">{statusText(entry)}</span>
              {#if entry.corrected}
                <span class="muted">Edited</span>
              {/if}
              {#if entry.status === 'failed' && !isCancelledEvent(entry)}
                <button
                  class="ghost retry-btn"
                  aria-label="Retry delivery for {entry.state.rawTitle}"
                  onclick={() => retryOne(entry.id)}
                >
                  Retry
                </button>
              {/if}
              {#if canEditLocalMetadata(entry)}
                <button class="ghost" onclick={() => startMetadataEdit(entry)}
                  >Edit title/type</button
                >
              {/if}
              {#if !entry.startedOnly}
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
                onclick={() => removeOne(entry.id)}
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
          </li>
        {/each}
      </ul>
    {/each}

    {#if indexed ? page > 0 || more : pageCount > 1}
      <nav class="pager">
        <button disabled={page === 0} onclick={prevPage}>Prev</button>
        <span class="muted">page {page + 1}{indexed ? '' : ` of ${pageCount}`}</span>
        <button disabled={indexed ? !more : page >= pageCount - 1} onclick={nextPage}>Next</button>
      </nav>
    {/if}

    <div class="danger-zone">
      <p class="muted note">
        Deleting stops queued delivery, but cannot undo a request already sent or in progress. Edits
        to delivered records change local history only.
      </p>
      {#if confirmingClear}
        <span class="muted"
          >Delete all {indexed ? total : all.length} local entries? This cannot be undone.</span
        >
        <button class="danger" onclick={removeAll}>Yes, delete all</button>
        <button class="ghost" onclick={() => (confirmingClear = false)}>Cancel</button>
      {:else}
        <button class="danger" onclick={() => (confirmingClear = true)}>Delete all…</button>
      {/if}
    </div>
  {/if}
</section>

<NetflixImport />
<YouTubeImport />
<PrimeVideoImport />

<style>
.history {
  display: flex;
  flex-direction: column;
  gap: 0.9rem;
}
.small {
  font-size: 0.8rem;
}
p {
  margin: 0;
}

.art-offer {
  display: flex;
  align-items: center;
  gap: 0.85rem;
  flex-wrap: wrap;
  padding: 0.75rem 0.9rem;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: linear-gradient(120deg, var(--accent-soft), transparent 70%);
}
.art-offer p {
  flex: 1 1 18rem;
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
}
.offer-actions {
  display: flex;
  gap: 0.4rem;
}

.stats {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr));
  gap: 0.6rem;
}
.stat {
  display: flex;
  flex-direction: column;
  gap: 0.2rem;
  padding: 0.7rem 0.85rem;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--surface-2);
}
.stat span {
  font-size: 0.72rem;
  font-weight: 650;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--muted);
}
.stat b {
  font-size: 1.45rem;
  font-variant-numeric: tabular-nums;
  line-height: 1.1;
}
.stat.bad b {
  color: var(--danger);
}

.sec {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.5rem;
}
.sec h3,
.day {
  margin: 0;
  font-size: 0.78rem;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--muted);
}
.continue-row {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: minmax(12rem, 14rem);
  gap: 0.75rem;
  overflow-x: auto;
  padding-bottom: 0.35rem;
  scroll-snap-type: x proximity;
}
.continue-card {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
  padding: 0.5rem 0.5rem 0.65rem;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--surface-2);
  color: var(--text);
  text-decoration: none;
  scroll-snap-align: start;
  transition:
    transform 0.15s ease,
    border-color 0.15s ease;
}
.continue-card:hover,
.continue-card:focus-visible {
  border-color: var(--accent);
  transform: translateY(-2px);
}
.continue-title {
  font-weight: 600;
  line-height: 1.3;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.filters {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  align-items: center;
  padding: 0.6rem;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--surface-2);
}
.filters:has(+ .filters) {
  border-bottom: none;
  border-bottom-left-radius: 0;
  border-bottom-right-radius: 0;
}
.filters + .filters {
  margin-top: -0.9rem;
  padding-top: 0;
  border-top: none;
  border-top-left-radius: 0;
  border-top-right-radius: 0;
}
.filters input[type='search'] {
  flex: 1;
  min-width: 140px;
}
.date-filter {
  display: flex;
  align-items: center;
  gap: 0.3rem;
  white-space: nowrap;
  font-size: 0.85rem;
  color: var(--muted);
}
.date-filter input {
  font-size: 0.8rem;
  padding: 0.2rem 0.4rem;
}

.day {
  margin-top: 0.4rem;
}
.rows {
  list-style: none;
  padding: 0;
  margin: 0;
  display: flex;
  flex-direction: column;
  border: 1px solid var(--border);
  border-radius: 12px;
  overflow: hidden;
}
.rows li {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  flex-wrap: wrap;
  padding: 0.6rem 0.75rem;
  transition: background 0.12s ease;
}
.rows li + li {
  border-top: 1px solid var(--border);
}
.rows li:hover {
  background: var(--accent-soft);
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
  gap: 0.1rem;
  min-width: 0;
  /* The title keeps room next to the thumbnail; status and actions wrap below on narrow screens. */
  flex: 1 1 11rem;
}
.title {
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.main .muted {
  font-size: 0.85rem;
}
.resume {
  align-self: flex-start;
  margin-top: 0.2rem;
  padding: 0.1rem 0.55rem;
  border: 1px solid var(--accent);
  border-radius: 999px;
  font-size: 0.78rem;
  font-weight: 600;
  color: var(--accent);
  text-decoration: none;
}
.resume:hover,
.resume:focus-visible {
  background: var(--accent);
  color: var(--accent-text);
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
.error {
  color: var(--danger);
}
.icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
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
}
.danger-zone {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  flex-wrap: wrap;
  padding-top: 0.75rem;
  border-top: 1px solid var(--border);
}
.note {
  flex-basis: 100%;
  font-size: 0.8rem;
}

@media (max-width: 30rem) {
  .rows li {
    padding: 0.55rem;
  }
}
@media (prefers-reduced-motion: reduce) {
  .continue-card {
    transition: none;
  }
  .continue-card:hover {
    transform: none;
  }
}
</style>
