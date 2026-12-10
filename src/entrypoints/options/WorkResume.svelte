<script lang="ts">
import { onMount } from 'svelte';
import { applicationLedger } from '../../core/ledger/runtime';
import {
  BOOKMARK_UNITS,
  JOURNAL_KEY,
  changeJournal,
  deleteReadingBookmark,
  readJournal,
  saveReadingBookmark,
  type Journal,
  type ReadingBookmark,
} from '../../core/journal';
import { onLocalChange } from '../../core/storage';
import { collectResumeSource, type WorkResumeSource } from '../../core/work-resume';
import { mediaLabel } from '../../ui/format';

let { workId }: { workId: string } = $props();
let data = $state<Journal>({ version: 1, works: [], occurrences: [], edges: [] });
let sources = $state<WorkResumeSource[]>([]);
let editionId = $state('');
let unit = $state<ReadingBookmark['unit']>('page');
let position = $state<number | undefined>(1);
let total = $state<number | undefined>();
let busy = $state(false);
let loading = $state(false);
let note = $state('');
let sourceNote = $state('');
let disposed = false;
let version = 0;
const editions = $derived((data.editions ?? []).filter((row) => row.workId === workId));
const bookmarks = $derived((data.readingBookmarks ?? []).filter((row) => row.workId === workId));
const linkCount = $derived((data.libraryLinks ?? []).filter((row) => row.workId === workId).length);

async function refresh() {
  try {
    const result = await readJournal();
    if (!disposed) {
      data = result;
      if (!editions.some((row) => row.id === editionId)) editionId = editions[0]?.id ?? '';
    }
  } catch {
    if (!disposed) note = 'Unable to load bookmarks.';
  }
}

onMount(() => {
  void refresh();
  const off = onLocalChange(
    () => {
      version++;
      sources = [];
      loading = false;
      sourceNote = '';
      void refresh();
    },
    (key) => key === JOURNAL_KEY,
  );
  return () => {
    disposed = true;
    version++;
    off();
  };
});

async function loadSources() {
  const current = ++version;
  loading = true;
  sourceNote = '';
  sources = [];
  try {
    const journal = await readJournal();
    const links = new Map(
      (journal.libraryLinks ?? [])
        .filter((row) => row.workId === workId)
        .map((row) => [row.key, row]),
    );
    const ledger = await applicationLedger();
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
    if (disposed || current !== version) return;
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

function edit(row: ReadingBookmark) {
  editionId = row.editionId;
  unit = row.unit;
  position = row.position;
  total = row.total;
}

async function save(event: SubmitEvent) {
  event.preventDefault();
  if (!editionId || position === undefined || busy) return;
  const fields = { workId, editionId, unit, position, total };
  busy = true;
  try {
    await changeJournal((value) => saveReadingBookmark(value, fields));
    await refresh();
    note = 'Manual bookmark saved.';
  } catch (error) {
    note = error instanceof Error ? error.message : 'Unable to save bookmark.';
  } finally {
    busy = false;
  }
}

async function remove(id: string) {
  if (!window.confirm('Remove this manual bookmark?')) return;
  busy = true;
  try {
    await changeJournal((value) => deleteReadingBookmark(value, id));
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
  <summary>Resume this work</summary>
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
          disabled={busy}
        /></label
      >
      <label class="field"
        >Total (optional) <input
          type="number"
          min="0"
          step={unit === 'chapter' ? 'any' : '1'}
          bind:value={total}
          disabled={busy}
        /></label
      >
      <button class="primary" type="submit" disabled={busy}>Save reading bookmark</button>
    </form>
    {#each bookmarks as row (row.id)}
      <p>
        {editions.find((item) => item.id === row.editionId)?.label} · {row.unit}
        {row.position}{row.total === undefined ? '' : ' / ' + row.total}
      </p>
      <div class="split">
        <button disabled={busy} onclick={() => edit(row)}>Edit bookmark</button><button
          disabled={busy}
          onclick={() => remove(row.id)}>Remove bookmark</button
        >
      </div>
    {/each}
  {/if}
  {#if note}<p role="status">{note}</p>{/if}
</details>

<style>
p {
  overflow-wrap: anywhere;
}
</style>
