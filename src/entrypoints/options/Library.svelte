<script lang="ts">
import { onMount } from 'svelte';
import { localDate } from '../../core/library-reminders';
import AiringWatches from './AiringWatches.svelte';
import ChapterWatches from './ChapterWatches.svelte';
import LibraryWorkLink from './LibraryWorkLink.svelte';
import AnilistAccountActions from './AnilistAccountActions.svelte';
import { nextAiringEpisode, type AiringEpisode } from '../../core/airing-schedule';
import { applicationLedger } from '../../core/ledger/runtime';
import { onLocalChange } from '../../core/storage';
import {
  clearPersonalEntriesReversible,
  collectLibraryTitle,
  libraryKey,
  loadPersonalEntries,
  parseLibraryTags,
  personalEntrySnapshot,
  removePersonalEntryReversible,
  restorePersonalEntry,
  savePersonalEntryReversible,
  StalePersonalEntryError,
  undoClearPersonalEntries,
  undoPersonalEntrySave,
  type LibraryTitle,
  type PersonalEntry,
  type PersonalEntrySaveChange,
  type RemovedPersonalEntry,
} from '../../core/library';
import {
  eventDisplayTitle,
  kindLabel,
  mediaLabel,
  resumeSource,
  statusLabel,
} from '../../ui/format';
import type { ScrobbleEvent } from '../../types';

let titles = $state<LibraryTitle[]>([]);
let personal = $state<PersonalEntry[]>([]);
let loading = $state(true);
let saving = $state(false);
let error = $state('');
let notice = $state('');
let query = $state('');
let favouritesOnly = $state(false);
let tagFilter = $state('');
let tagDraft = $state('');
const tags = $derived(
  [
    ...new Set(personal.flatMap((entry) => entry.tags ?? []).map((tag) => tag.toLowerCase())),
  ].sort(),
);
let page = $state(0);
let selected = $state<PersonalEntry | null>(null);
let reviewedPersonal: PersonalEntry | undefined;
// These tokens are replaced whole, never edited. Keep snapshots plain so WebExtension storage
// can clone their entries when a person explicitly undoes an edit or removal.
let lastRemovedPersonal = $state.raw<RemovedPersonalEntry | null>(null);
let lastSavedPersonal = $state.raw<PersonalEntrySaveChange | null>(null);
let lastClearedPersonal = $state.raw<PersonalEntry[] | null>(null);
let occurrences = $state<ScrobbleEvent[]>([]);
let detailLoading = $state(false);
let schedule = $state<AiringEpisode | null>(null);
let scheduleNote = $state('');
let scheduleBusy = $state(false);
let scheduleVersion = 0;
const selectedItem = $derived(titles.find((item) => item.key === selected?.key));
const selectedPersonal = $derived(personal.find((item) => item.key === selected?.key));
const selectedTitle = $derived(selectedItem ? selected?.title : selectedPersonal?.title);
const animeId = $derived(
  titles.find((item) => item.key === selected?.key)?.latest.resolved?.ids.anilist,
);

async function checkSchedule() {
  if (!selected || typeof animeId !== 'number' || scheduleBusy) return;
  const version = ++scheduleVersion;
  scheduleBusy = true;
  schedule = null;
  scheduleNote = '';
  try {
    const result = await nextAiringEpisode(animeId);
    if (version !== scheduleVersion || disposed) return;
    schedule = result;
    if (!result) scheduleNote = 'No next episode is scheduled by AniList.';
  } catch {
    if (version === scheduleVersion && !disposed) {
      scheduleNote = 'Schedule unavailable. Check AniList access and try again later.';
    }
  } finally {
    if (version === scheduleVersion) scheduleBusy = false;
  }
}
let detailMore = $state(false);
let detailCursor: [number, string] | undefined;
let generation = 0;
let detailGeneration = 0;
let historyNotice = 0;
let historyRevision: number | undefined;
let historyStale = $state(false);
let disposed = false;
const PAGE_SIZE = 30;

const rows = $derived.by(() => {
  const map = new Map(titles.map((item) => [item.key, item]));
  const savedByKey = new Map(personal.map((entry) => [entry.key, entry]));
  const keys = new Set([...map.keys(), ...personal.map((entry) => entry.key)]);
  return [...keys]
    .map((key) => {
      const item = map.get(key);
      const saved = savedByKey.get(key);
      return {
        key,
        item,
        saved,
        title: item ? eventDisplayTitle(item.latest) : (saved?.title ?? ''),
      };
    })
    .filter(
      (row) =>
        (!favouritesOnly || row.saved?.favourite) &&
        (!tagFilter || row.saved?.tags?.some((tag) => tag.toLowerCase() === tagFilter)) &&
        row.title.toLowerCase().includes(query.trim().toLowerCase()),
    );
});
const visible = $derived(rows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE));

function resetCapturedDetail() {
  detailGeneration++;
  detailCursor = undefined;
  detailLoading = false;
  detailMore = false;
  occurrences = [];
  scheduleVersion++;
  schedule = null;
  scheduleBusy = false;
  scheduleNote = '';
}

function invalidateHistory() {
  generation++;
  historyRevision = undefined;
  historyStale = true;
  titles = [];
  page = 0;
  loading = false;
  // Personal details and drafts are separate from observations in the ledger.
  resetCapturedDetail();
}

async function readableHistoryRevision(): Promise<number | undefined> {
  try {
    return await (await applicationLedger()).historyProjectionRevision();
  } catch {
    // Without a readable History projection we cannot attest the displayed captures.
    return undefined;
  }
}

async function recheckHistory() {
  const expected = historyRevision;
  if (expected === undefined) return;
  const version = generation;
  const current = await readableHistoryRevision();
  if (!disposed && generation === version && current !== expected) invalidateHistory();
}

function recheckVisibleHistory() {
  if (document.visibilityState === 'visible') void recheckHistory();
}

async function refresh() {
  const version = ++generation;
  historyRevision = undefined;
  loading = true;
  error = '';
  titles = [];
  resetCapturedDetail();
  try {
    const ledger = await applicationLedger();
    const revision = await ledger.historyProjectionRevision();
    const stored = await loadPersonalEntries();
    const map = new Map<string, LibraryTitle>();
    let cursor: [number, string] | undefined;
    for (;;) {
      const batch = await ledger.historyPage(250, cursor);
      if (disposed || version !== generation) return;
      for (const event of batch) collectLibraryTitle(map, event);
      if (batch.length < 250) break;
      const tail = batch.at(-1)!;
      cursor = [tail.createdAt, tail.id];
    }
    const noticed = historyNotice;
    const finalRevision = await ledger.historyProjectionRevision();
    if (disposed || version !== generation) return;
    if (revision !== finalRevision || noticed !== historyNotice) {
      invalidateHistory();
      return;
    }
    historyRevision = revision;
    historyStale = false;
    personal = stored;
    titles = [...map.values()];
    page = 0;
    if (selected && map.has(selected.key)) {
      detailMore = true;
      void loadOccurrences();
    }
  } catch {
    if (!disposed && version === generation) {
      invalidateHistory();
      error = 'Unable to load the library. Try Refresh.';
    }
  } finally {
    if (!disposed && version === generation) loading = false;
  }
}

function openTitle(key: string, title: string, saved?: PersonalEntry) {
  reviewedPersonal = saved ? personalEntrySnapshot(saved) : undefined;
  selected = saved ? { ...saved } : { key, title, favourite: false, note: '', reminder: '' };
  lastSavedPersonal = null;
  lastRemovedPersonal = null;
  lastClearedPersonal = null;
  tagDraft = saved?.tags?.join(', ') ?? '';
  resetCapturedDetail();
  notice = '';
  if (historyRevision !== undefined && titles.some((item) => item.key === key)) {
    detailMore = true;
    void loadOccurrences();
  }
}

async function loadOccurrences() {
  const revision = historyRevision;
  if (!selected || revision === undefined) return;
  const version = ++detailGeneration;
  const key = selected.key;
  detailLoading = true;
  error = '';
  try {
    const ledger = await applicationLedger();
    const matches: ScrobbleEvent[] = [];
    let cursor = detailCursor;
    let more = true;
    while (matches.length < 50 && more) {
      const batch = await ledger.historyPage(250, cursor);
      if (disposed || version !== detailGeneration) return;
      more = batch.length === 250;
      for (const event of batch) {
        cursor = [event.createdAt, event.id];
        if (libraryKey(event) === key && event.lastError !== 'Cancelled by user') {
          matches.push(event);
        }
        if (matches.length === 50) {
          more = true;
          break;
        }
      }
    }
    const current = await ledger.historyProjectionRevision();
    if (disposed || version !== detailGeneration) return;
    if (current !== revision) {
      invalidateHistory();
      return;
    }
    detailCursor = cursor;
    detailMore = more;
    occurrences = [...occurrences, ...matches];
  } catch {
    if (!disposed && version === detailGeneration) {
      invalidateHistory();
      error = 'Unable to load occurrences. Try Refresh.';
    }
  } finally {
    if (!disposed && version === detailGeneration) detailLoading = false;
  }
}

function closeTitle() {
  resetCapturedDetail();
  selected = null;
  reviewedPersonal = undefined;
  lastSavedPersonal = null;
  notice = '';
}

async function save() {
  if (!selected || (!selectedItem && !selectedPersonal) || loading || saving) return;
  const captureOnly = !selectedPersonal;
  const captureRevision = historyRevision;
  saving = true;
  error = '';
  notice = '';
  try {
    if (captureOnly) {
      const current = await readableHistoryRevision();
      if (disposed) return;
      if (
        current === undefined ||
        current !== captureRevision ||
        historyRevision !== captureRevision
      ) {
        invalidateHistory();
        error = 'Could not confirm this capture. Refresh before saving personal details.';
        return;
      }
    }
    if (!selected || (!selectedItem && !selectedPersonal)) return;
    lastSavedPersonal = await savePersonalEntryReversible(
      {
        ...selected,
        tags: parseLibraryTags(tagDraft),
      },
      reviewedPersonal,
    );
    reviewedPersonal = lastSavedPersonal.applied;
    lastRemovedPersonal = null;
    lastClearedPersonal = null;
    personal = await loadPersonalEntries();
    notice = 'Saved on this device.';
  } catch (e) {
    if (e instanceof StalePersonalEntryError) {
      lastSavedPersonal = null;
      error = e.message + ' Copy any unsaved edits first.';
    } else {
      error = 'Could not save. Check the rating, date, tags and storage limit.';
    }
  } finally {
    saving = false;
  }
}

async function undoPersonalSave() {
  const change = lastSavedPersonal;
  if (!change || saving) return;
  saving = true;
  error = '';
  try {
    await undoPersonalEntrySave(change);
    lastSavedPersonal = null;
    reviewedPersonal = change.previous?.entry;
    personal = await loadPersonalEntries();
    if (change.previous) {
      selected = { ...change.previous.entry };
      tagDraft = change.previous.entry.tags?.join(', ') ?? '';
      notice = 'Personal details restored.';
    } else {
      if (selected) {
        const { key, title } = selected;
        selected = { key, title, favourite: false, note: '', reminder: '' };
      }
      tagDraft = '';
      notice = 'Personal details change undone.';
    }
  } catch (e) {
    if (e instanceof StalePersonalEntryError) lastSavedPersonal = null;
    error = e instanceof Error ? e.message : 'Unable to restore personal details.';
  } finally {
    saving = false;
  }
}

async function remove() {
  if (!selected || !reviewedPersonal || saving) return;
  const key = selected.key;
  const reviewed = personalEntrySnapshot(reviewedPersonal);
  if (!window.confirm('Delete the private details for this title?')) return;
  saving = true;
  error = '';
  try {
    const removed = await removePersonalEntryReversible(key, reviewed);
    lastRemovedPersonal = removed ?? null;
    lastSavedPersonal = null;
    lastClearedPersonal = null;
    personal = await loadPersonalEntries();
    tagFilter = '';
    closeTitle();
  } catch (cause) {
    error =
      cause instanceof StalePersonalEntryError
        ? cause.message + ' Nothing was deleted. Copy any unsaved edits first.'
        : 'Unable to delete personal details.';
  } finally {
    saving = false;
  }
}

async function undoRemove() {
  const removed = lastRemovedPersonal;
  if (!removed || saving) return;
  saving = true;
  error = '';
  try {
    await restorePersonalEntry(removed);
    lastRemovedPersonal = null;
    personal = await loadPersonalEntries();
    notice = 'Personal details restored.';
  } catch (e) {
    error = e instanceof Error ? e.message : 'Unable to restore personal details.';
  } finally {
    saving = false;
  }
}

async function clear() {
  if (saving || loading || !personal.length) return;
  const reviewed = personal.map(personalEntrySnapshot);
  if (
    !window.confirm(
      'Delete all favourites, ratings, private notes, tags and reminder dates? History stays unchanged.',
    )
  )
    return;
  saving = true;
  error = '';
  try {
    const cleared = await clearPersonalEntriesReversible(reviewed);
    personal = [];
    lastRemovedPersonal = null;
    lastSavedPersonal = null;
    tagFilter = '';
    closeTitle();
    lastClearedPersonal = cleared.length ? cleared : null;
  } catch (cause) {
    error =
      cause instanceof StalePersonalEntryError
        ? 'Personal details changed elsewhere. Nothing was deleted. Click Refresh in Library to review the current collection.'
        : 'Unable to clear personal details.';
  } finally {
    saving = false;
  }
}

async function undoClear() {
  const cleared = lastClearedPersonal;
  if (!cleared || saving) return;
  saving = true;
  error = '';
  try {
    await undoClearPersonalEntries(cleared);
    lastClearedPersonal = null;
    personal = await loadPersonalEntries();
    notice = 'Personal details restored.';
  } catch (e) {
    error = e instanceof Error ? e.message : 'Unable to restore personal details.';
  } finally {
    saving = false;
  }
}

function today(): string {
  const date = new Date();
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');
}

onMount(() => {
  void refresh();
  const unsubscribe = onLocalChange(
    () => {
      historyNotice++;
      void recheckHistory();
    },
    (key) => key === 'history',
  );
  window.addEventListener('focus', recheckVisibleHistory);
  document.addEventListener('visibilitychange', recheckVisibleHistory);
  return () => {
    disposed = true;
    generation++;
    detailGeneration++;
    unsubscribe();
    window.removeEventListener('focus', recheckVisibleHistory);
    document.removeEventListener('visibilitychange', recheckVisibleHistory);
  };
});
</script>

<ChapterWatches />

<AiringWatches
  id={typeof animeId === 'number' &&
  titles.find((item) => item.key === selected?.key)?.latest.state.kind === 'anime'
    ? animeId
    : undefined}
  title={selectedTitle}
/>

<section class="card">
  <h2>Library</h2>
  <p class="muted">
    Your watched and read titles, with personal details kept on this device. Unverified identities
    remain separate rather than being guessed from names.
  </p>
  {#if error}<p role="alert">{error}</p>{/if}
  {#if historyStale}
    <p role="status">History changed. Refresh Library to look up current captures.</p>
  {/if}
  {#if selected}
    <button class="ghost" disabled={saving} onclick={closeTitle}>Back to library</button>
    {#if historyStale}
      <button class="ghost" disabled={saving || loading} onclick={refresh}
        >Refresh captured History</button
      >
    {/if}
    <h3>{selectedTitle ?? 'Personal details'}</h3>
    {#if !selectedItem && !selectedPersonal && !loading}
      <p class="muted">
        This capture is no longer available. Copy any unsaved details before leaving.
      </p>
    {/if}
    <label
      ><input type="checkbox" bind:checked={selected.favourite} disabled={saving} /> Favourite</label
    >
    <label class="field">
      Rating (1–10, optional)
      <input
        type="number"
        min="1"
        max="10"
        step="1"
        bind:value={selected.rating}
        disabled={saving}
      />
    </label>
    <label class="field">
      Private note
      <textarea rows="4" maxlength="2000" bind:value={selected.note} disabled={saving}></textarea>
    </label>
    <label class="field">
      Check again on
      <input type="date" bind:value={selected.reminder} disabled={saving} />
    </label>
    <p class="muted">
      A chosen date shown in Library. Optional alerts can be enabled in Preferences; this does not
      discover releases automatically.
    </p>
    <label class="field">
      Collection tags (comma separated)
      <input bind:value={tagDraft} maxlength="600" disabled={saving} />
    </label>
    <div class="actions">
      <button
        class="primary"
        disabled={saving || loading || (!selectedItem && !selectedPersonal)}
        onclick={save}>Save personal details</button
      >
      <button class="ghost" disabled={saving || !selectedPersonal} onclick={remove}
        >Delete personal details</button
      >
    </div>
    {#if notice}<p role="status">{notice}</p>{/if}
    {#if lastSavedPersonal}
      <button class="ghost" disabled={saving} onclick={() => void undoPersonalSave()}
        >Undo personal detail change</button
      >
    {/if}
    {#if typeof animeId === 'number' && titles.find((item) => item.key === selected?.key)?.latest.state.kind === 'anime'}
      <h3>Next episode</h3>
      <p class="muted">
        Look up the confirmed AniList anime ID. No title or viewing history is sent.
      </p>
      <button class="ghost" disabled={scheduleBusy} onclick={checkSchedule}
        >Check AniList schedule</button
      >
      {#if schedule}
        <p>Episode {schedule.episode} · {new Date(schedule.airingAt * 1000).toLocaleString()}</p>
        <button
          class="ghost"
          disabled={saving}
          onclick={() => {
            if (selected && schedule) selected.reminder = localDate(schedule.airingAt * 1000);
          }}>Use airing date as reminder</button
        >
      {/if}
      {#if scheduleNote}<p role="status">{scheduleNote}</p>{/if}
    {/if}
    {#if selectedItem}
      {#key selected.key}
        <LibraryWorkLink libraryKey={selected.key} kind={selectedItem.latest.state.kind} />
        {#if typeof animeId === 'number' && (selectedItem.latest.state.kind === 'anime' || selectedItem.latest.state.kind === 'manga')}
          <AnilistAccountActions target={{ id: animeId, kind: selectedItem.latest.state.kind }} />
        {/if}
      {/key}
    {/if}
    <h3>Occurrences</h3>
    {#each occurrences as event (event.id)}
      <div class="occurrence">
        <span>{mediaLabel(event.state) || kindLabel(event.state.kind)}</span>
        <span class="muted">
          {new Date(event.createdAt).toLocaleString()} ·
          {event.startedOnly ? 'Started' : statusLabel(event.status)}
        </span>
        {#if resumeSource(event)}
          <a href={resumeSource(event)} target="_blank" rel="noopener noreferrer">Open source</a>
        {/if}
      </div>
    {/each}
    {#if detailLoading}
      <p role="status">Loading occurrences…</p>
    {:else if !occurrences.length}
      <p class="muted">No retained occurrences for this identity.</p>
    {/if}
    {#if detailMore}<button disabled={detailLoading} onclick={loadOccurrences}>Load more</button
      >{/if}
  {:else}
    {#if lastRemovedPersonal}
      <div class="actions">
        <span>Personal details deleted.</span>
        <button class="ghost" disabled={saving} onclick={() => void undoRemove()}
          >Undo delete</button
        >
      </div>
    {/if}
    {#if lastClearedPersonal}
      <div class="actions">
        <span>Personal details cleared.</span>
        <button class="ghost" disabled={saving} onclick={() => void undoClear()}>Undo clear</button>
      </div>
    {/if}
    {#if notice}<p role="status">{notice}</p>{/if}
    <div class="actions">
      <input
        type="search"
        placeholder="Find a title"
        aria-label="Find a library title"
        bind:value={query}
        oninput={() => (page = 0)}
      />
      <label
        ><input type="checkbox" bind:checked={favouritesOnly} onchange={() => (page = 0)} /> Favourites
        only</label
      >
      <label>
        Collection
        <select aria-label="Collection" bind:value={tagFilter} onchange={() => (page = 0)}>
          <option value="">All collections</option>
          {#each tags as tag (tag)}
            <option value={tag}>{tag}</option>
          {/each}
        </select>
      </label>
      <button disabled={loading || saving} onclick={refresh}>Refresh</button>
    </div>
    {#if loading}
      <p role="status">Loading library…</p>
    {:else if !visible.length}
      <p class="muted">No matching titles. Watch or read something on an enabled site first.</p>
    {:else}
      {#each visible as row (row.key)}
        <button class="title-row" onclick={() => openTitle(row.key, row.title, row.saved)}>
          <strong>{row.title}</strong>
          <span class="muted">
            {row.item ? kindLabel(row.item.latest.state.kind) : 'Saved details'} ·
            {row.item?.completed ?? 0} completed · {row.item?.started ?? 0} started
            {#if row.saved?.favourite}
              · Favourite{/if}
            {#if row.saved?.rating}
              · {row.saved.rating}/10{/if}
            {#if row.saved?.reminder && row.saved.reminder <= today()}
              · Check due{/if}
          </span>
        </button>
      {/each}
      <div class="actions">
        <button disabled={page === 0} onclick={() => page--}>Previous</button>
        <span>{page + 1} / {Math.ceil(rows.length / PAGE_SIZE)}</span>
        <button disabled={(page + 1) * PAGE_SIZE >= rows.length} onclick={() => page++}>Next</button
        >
      </div>
    {/if}
    <p class="muted">
      Personal details are not sent to services or included in history exports or encrypted sync.
    </p>
    <button class="ghost" disabled={saving || loading || !personal.length} onclick={clear}
      >Clear personal details…</button
    >
  {/if}
</section>

<style>
.actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
  margin: 0.75rem 0;
}
.title-row,
.occurrence {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  width: 100%;
  text-align: left;
  padding: 0.7rem;
  margin: 0.4rem 0;
  overflow-wrap: anywhere;
  border: 1px solid var(--border);
  border-radius: 8px;
}
.title-row:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.field {
  display: grid;
  gap: 0.25rem;
  margin: 0.75rem 0;
}
</style>
