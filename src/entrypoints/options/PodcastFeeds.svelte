<script lang="ts">
import { onMount } from 'svelte';
import {
  PodcastHostAccessRequired,
  assertPodcastAccess,
  requestPodcastAccess,
} from '../../core/podcast-feed-access';
import { onLocalChange } from '../../core/storage';
import {
  OPML_IMPORT_BYTES,
  PODCAST_FEEDS_KEY,
  PODCAST_MAX_SECONDS,
  PODCAST_RESTORE_BYTES,
  PODCAST_RESTORE_TOO_LARGE,
  addPodcastFeed,
  changePodcastFeeds,
  clearPodcastResume,
  deletePodcastFeed,
  deletePodcastSegment,
  editPodcastSegment,
  fetchPodcastFeed,
  finishPodcastEpisode,
  listPodcastFeeds,
  podcastFeedUrl,
  podcastProgressExport,
  previewOpmlImport,
  previewPodcastRestore,
  recordPodcastResume,
  recordPodcastSegment,
  refreshPodcastFeed,
  restorePodcastProgress,
  type OpmlPreview,
  type PodcastFeedState,
  type PodcastSegment,
  type PodcastSegmentRef,
} from '../../core/podcast-feeds';

let data = $state<PodcastFeedState>({ version: 1, feeds: [] });
let feedUrl = $state('');
let selectedFeedId = $state('');
let selectedGuid = $state('');
let position = $state<number | undefined>();
let segmentStart = $state<number | undefined>();
let segmentEnd = $state<number | undefined>();
let editingSegment = $state<PodcastSegmentRef | null>(null);
let editSegmentStart = $state<number | undefined>();
let editSegmentEnd = $state<number | undefined>();
let busy = $state(true);
let note = $state('');
let opmlPreview = $state<OpmlPreview | null>(null);
let restorePreview = $state<PodcastFeedState | null>(null);
let restoreRaw = '';
let disposed = false;
const feeds = $derived(data.feeds);
const options = $derived(
  data.feeds.flatMap((feed) =>
    feed.episodes.map((episode) => ({
      key: JSON.stringify([feed.id, episode.guid]),
      label: feed.title + ' · ' + episode.title + ' · GUID ' + episode.guid,
    })),
  ),
);
const selectedKey = $derived(JSON.stringify([selectedFeedId, selectedGuid]));
const opmlSummary = $derived(
  opmlPreview
    ? opmlPreview.urls.length +
        ' new · ' +
        opmlPreview.duplicates +
        ' duplicate(s) skipped · ' +
        opmlPreview.malformed +
        ' malformed skipped' +
        (opmlPreview.limitSkipped ? ' · ' + opmlPreview.limitSkipped + ' skipped at feed cap' : '')
    : '',
);
const restoreSummary = $derived(restorePreview ? restoreSummaryFor(restorePreview) : '');

function restoreSummaryFor(state: PodcastFeedState): string {
  let episodes = 0;
  let finished = 0;
  let segments = 0;
  for (const feed of state.feeds) {
    for (const episode of feed.episodes) {
      episodes++;
      if (episode.finished) finished++;
      segments += episode.segments.length;
    }
  }
  return (
    state.feeds.length +
    ' feeds · ' +
    episodes +
    ' episodes · ' +
    finished +
    ' finished · ' +
    segments +
    ' listened segments'
  );
}
const selectedFeed = $derived(data.feeds.find((feed) => feed.id === selectedFeedId));
const selectedEpisode = $derived(
  selectedFeed?.episodes.find((episode) => episode.guid === selectedGuid),
);

async function refresh() {
  try {
    const next = await listPodcastFeeds();
    if (disposed) return;
    data = next;
    const valid = next.feeds.some(
      (feed) =>
        feed.id === selectedFeedId &&
        feed.episodes.some((episode) => episode.guid === selectedGuid),
    );
    if (!valid) {
      const first = next.feeds[0];
      selectedFeedId = first?.id ?? '';
      selectedGuid = first?.episodes[0]?.guid ?? '';
      resetSegmentEdit();
    }
  } catch {
    if (!disposed) note = 'Unable to load podcast feeds.';
  }
}

onMount(() => {
  void refresh().finally(() => {
    if (!disposed) busy = false;
  });
  const off = onLocalChange(
    () => void refresh(),
    (key) => key === PODCAST_FEEDS_KEY,
  );
  return () => {
    disposed = true;
    off();
  };
});

async function allowHosts(urls: readonly string[]) {
  if (busy || !urls.length) return;
  busy = true;
  note = '';
  try {
    note = (await requestPodcastAccess(urls, import.meta.env.FIREFOX))
      ? 'Podcast feed host access granted.'
      : 'Podcast feed host access not granted.';
  } catch {
    note = 'Unable to request feed host access.';
  } finally {
    busy = false;
  }
}

function requireFeedAccess(url: string) {
  return assertPodcastAccess(url, import.meta.env.FIREFOX);
}

function omittedFetched(kept: readonly { guid: string }[], fetched: readonly { guid: string }[]) {
  const guids = new Set(kept.map((episode) => episode.guid));
  return fetched.some((episode) => !guids.has(episode.guid));
}

async function add(event: SubmitEvent) {
  event.preventDefault();
  if (busy || !feedUrl.trim()) return;
  busy = true;
  note = '';
  try {
    const canonical = podcastFeedUrl(feedUrl).href;
    await requireFeedAccess(canonical);
    const parsed = await fetchPodcastFeed(canonical);
    let feedId = '';
    let guid = '';
    let omitted = false;
    await changePodcastFeeds(
      (state) => {
        const next = addPodcastFeed(state, canonical, parsed);
        const feed = next.feeds.find((row) => row.url === canonical);
        feedId = feed?.id ?? '';
        guid = feed?.episodes[0]?.guid ?? '';
        omitted = omittedFetched(feed?.episodes ?? [], parsed.episodes);
        return next;
      },
      () => requireFeedAccess(canonical),
    );
    await refresh();
    if (feedId && guid) {
      selectedFeedId = feedId;
      selectedGuid = guid;
    }
    feedUrl = '';
    note =
      omitted || parsed.truncated
        ? 'Podcast feed saved. 200-episode window applied; existing progress kept.'
        : 'Podcast feed saved.';
  } catch (error) {
    note = error instanceof Error ? error.message : 'Unable to add podcast feed.';
  } finally {
    busy = false;
  }
}

function resetSegmentEdit() {
  editingSegment = null;
  editSegmentStart = undefined;
  editSegmentEnd = undefined;
}

async function savePosition(event: SubmitEvent) {
  event.preventDefault();
  if (busy || !selectedFeedId || !selectedGuid || position === undefined) return;
  const value = position;
  busy = true;
  note = '';
  try {
    await changePodcastFeeds((state) =>
      recordPodcastResume(state, {
        feedId: selectedFeedId,
        guid: selectedGuid,
        positionSeconds: value,
      }),
    );
    await refresh();
    note = 'Resume position saved.';
  } catch (error) {
    note = error instanceof Error ? error.message : 'Unable to save resume position.';
  } finally {
    busy = false;
  }
}

async function clearResume() {
  if (busy || !selectedFeedId || !selectedGuid) return;
  busy = true;
  note = '';
  try {
    await changePodcastFeeds((state) =>
      clearPodcastResume(state, { feedId: selectedFeedId, guid: selectedGuid }),
    );
    await refresh();
    note = 'Resume position cleared.';
  } catch (error) {
    note = error instanceof Error ? error.message : 'Unable to clear resume position.';
  } finally {
    busy = false;
  }
}

async function addSegment(event: SubmitEvent) {
  event.preventDefault();
  if (
    busy ||
    !selectedFeedId ||
    !selectedGuid ||
    segmentStart === undefined ||
    segmentEnd === undefined
  )
    return;
  const start = segmentStart;
  const end = segmentEnd;
  busy = true;
  note = '';
  try {
    await changePodcastFeeds((state) =>
      recordPodcastSegment(state, { feedId: selectedFeedId, guid: selectedGuid, start, end }),
    );
    resetSegmentEdit();
    await refresh();
    note = 'Listened segment recorded.';
  } catch (error) {
    note = error instanceof Error ? error.message : 'Unable to record listened segment.';
  } finally {
    busy = false;
  }
}

function segmentRef(segment: PodcastSegment): PodcastSegmentRef {
  return {
    feedId: selectedFeedId,
    guid: selectedGuid,
    expected: { start: segment.start, end: segment.end },
  };
}

function startSegmentEdit(segment: PodcastSegment) {
  if (busy || !selectedEpisode) return;
  editingSegment = segmentRef(segment);
  editSegmentStart = segment.start;
  editSegmentEnd = segment.end;
  note = '';
}

function cancelSegmentEdit() {
  resetSegmentEdit();
}

async function saveSegmentEdit(event: SubmitEvent) {
  event.preventDefault();
  if (
    busy ||
    !editingSegment ||
    editingSegment.feedId !== selectedFeedId ||
    editingSegment.guid !== selectedGuid ||
    editSegmentStart === undefined ||
    editSegmentEnd === undefined
  )
    return;
  const { feedId, guid, expected } = editingSegment;
  const target = { feedId, guid, expected: { start: expected.start, end: expected.end } };
  const start = editSegmentStart;
  const end = editSegmentEnd;
  busy = true;
  note = '';
  try {
    await changePodcastFeeds((state) => editPodcastSegment(state, { ...target, start, end }));
    await refresh();
    resetSegmentEdit();
    note = 'Listened segment updated.';
  } catch (error) {
    note = error instanceof Error ? error.message : 'Unable to update listened segment.';
  } finally {
    busy = false;
  }
}

async function removeSegment(segment: PodcastSegment) {
  if (busy || !selectedFeedId || !selectedGuid) return;
  const target = segmentRef(segment);
  busy = true;
  note = '';
  try {
    await changePodcastFeeds((state) => deletePodcastSegment(state, target));
    await refresh();
    resetSegmentEdit();
    note = 'Listened segment deleted.';
  } catch (error) {
    note = error instanceof Error ? error.message : 'Unable to delete listened segment.';
  } finally {
    busy = false;
  }
}

async function finish() {
  if (busy || !selectedFeedId || !selectedGuid) return;
  busy = true;
  note = '';
  try {
    await changePodcastFeeds((state) =>
      finishPodcastEpisode(state, { feedId: selectedFeedId, guid: selectedGuid }),
    );
    await refresh();
    note = 'Episode marked finished.';
  } catch (error) {
    note = error instanceof Error ? error.message : 'Unable to mark episode finished.';
  } finally {
    busy = false;
  }
}

async function remove(id: string) {
  if (!window.confirm('Remove this podcast feed and its local progress?')) return;
  busy = true;
  note = '';
  try {
    await changePodcastFeeds((state) => deletePodcastFeed(state, id));
    await refresh();
    note = 'Podcast feed removed.';
  } catch {
    note = 'Unable to remove podcast feed.';
  } finally {
    busy = false;
  }
}

async function loadOpml(file: File | undefined) {
  opmlPreview = null;
  note = '';
  if (!file || busy) return;
  busy = true;
  try {
    if (file.size > OPML_IMPORT_BYTES) throw new Error('OPML file is too large.');
    const text = await file.text();
    opmlPreview = previewOpmlImport(data, text);
    note = opmlPreview.urls.length
      ? opmlPreview.urls.length === 1
        ? '1 feed URL ready to import.'
        : opmlPreview.urls.length + ' feed URLs ready to import.'
      : 'No valid new feed URLs in OPML file.';
  } catch (error) {
    note = error instanceof Error ? error.message : 'Unable to read OPML file.';
  } finally {
    busy = false;
  }
}

function clearOpml() {
  opmlPreview = null;
  note = '';
}

async function refreshFeed(feedId: string) {
  if (busy) return;
  const feed = data.feeds.find((row) => row.id === feedId);
  if (!feed) return;
  busy = true;
  note = '';
  try {
    await requireFeedAccess(feed.url);
    const parsed = await fetchPodcastFeed(feed.url);
    let omitted = false;
    await changePodcastFeeds(
      (state) => {
        const next = refreshPodcastFeed(state, feedId, parsed);
        const saved = next.feeds.find((row) => row.id === feedId);
        omitted = omittedFetched(saved?.episodes ?? [], parsed.episodes);
        return next;
      },
      () => requireFeedAccess(feed.url),
    );
    await refresh();
    note = omitted
      ? 'Podcast feed refreshed. Saved progress kept; some new episodes did not fit.'
      : 'Podcast feed refreshed.';
  } catch (error) {
    note = error instanceof Error ? error.message : 'Unable to refresh podcast feed.';
  } finally {
    busy = false;
  }
}

async function importOpml() {
  if (busy || !opmlPreview || !opmlPreview.urls.length) return;
  const urls = [...opmlPreview.urls];
  busy = true;
  note = '';
  let imported = 0;
  let failed = 0;
  const waiting: string[] = [];
  try {
    for (const url of urls) {
      try {
        await requireFeedAccess(url);
        const parsed = await fetchPodcastFeed(url);
        let added = false;
        await changePodcastFeeds(
          (state) => {
            if (state.feeds.some((feed) => feed.url === url)) return state;
            added = true;
            return addPodcastFeed(state, url, parsed);
          },
          () => requireFeedAccess(url),
        );
        if (added) imported++;
      } catch (error) {
        if (error instanceof PodcastHostAccessRequired) waiting.push(url);
        else failed++;
      }
    }
    await refresh();
    opmlPreview = waiting.length
      ? { urls: waiting, duplicates: 0, malformed: 0, limitSkipped: 0 }
      : null;
    const label = imported === 1 ? '1 podcast feed imported' : imported + ' podcast feeds imported';
    const blocked = waiting.length ? ' · ' + waiting.length + ' need feed host access' : '';
    note = label + (failed ? ' · ' + failed + ' failed' : '') + blocked + '.';
  } finally {
    busy = false;
  }
}

function exportProgress() {
  if (busy) return;
  try {
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(podcastProgressExport(data), null, 2)], {
        type: 'application/json',
      }),
    );
    const link = document.createElement('a');
    link.href = url;
    link.download = 'omniscrobbler-podcast-progress.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    note = 'Podcast progress exported locally.';
  } catch {
    note = 'Unable to export podcast progress.';
  }
}

async function loadRestore(file: File | undefined) {
  restorePreview = null;
  restoreRaw = '';
  note = '';
  if (!file || busy) return;
  busy = true;
  try {
    if (file.size > PODCAST_RESTORE_BYTES) throw new Error(PODCAST_RESTORE_TOO_LARGE);
    const text = await file.text();
    restorePreview = await previewPodcastRestore(text);
    restoreRaw = text;
    note = 'Podcast progress ready to restore.';
  } catch (error) {
    note = error instanceof Error ? error.message : 'Unable to preview podcast restore.';
  } finally {
    busy = false;
  }
}

function clearRestore() {
  restorePreview = null;
  restoreRaw = '';
  note = '';
}

async function restoreProgress() {
  if (
    !restorePreview ||
    busy ||
    !window.confirm('Restore these podcast feeds and progress into the empty podcast store?')
  )
    return;
  busy = true;
  note = '';
  try {
    await restorePodcastProgress(restoreRaw);
    restorePreview = null;
    restoreRaw = '';
    resetSegmentEdit();
    await refresh();
    note = 'Podcast progress restored locally. No provider delivery.';
  } catch (error) {
    note = error instanceof Error ? error.message : 'Unable to restore podcast progress.';
    restorePreview = null;
    restoreRaw = '';
  } finally {
    busy = false;
  }
}
</script>

<div class="stack">
  <h3>Podcast feed tracking</h3>
  <p class="muted">
    Add an RSS podcast feed URL. Episodes are identified by each item's GUID. Resume position and
    listened segments are self-reported and can be edited or cleared locally; an episode stays
    unfinished until you mark it finished. Feeds are fetched only when you add, import or refresh
    them. Each feed keeps up to 200 episodes; saved progress takes priority over new, unplayed
    episodes.
  </p>
  <form class="stack" onsubmit={add}>
    <label class="field"
      >Podcast feed URL <input
        type="url"
        required
        maxlength="2000"
        bind:value={feedUrl}
        disabled={busy}
      /></label
    >
    <button
      type="button"
      disabled={busy || !feedUrl.trim()}
      onclick={() => void allowHosts([feedUrl])}>Allow feed host access</button
    >
    <button class="primary" type="submit" disabled={busy || !feedUrl.trim()}
      >Add podcast feed</button
    >
  </form>
  <div class="stack">
    <strong>Import OPML subscriptions</strong>
    <label class="field"
      >OPML subscription file <input
        type="file"
        accept=".opml,.xml,application/xml,text/xml"
        disabled={busy}
        onchange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          void loadOpml(file);
        }}
      /></label
    >
    {#if opmlPreview}
      <div class="stack">
        <p class="muted">{opmlSummary}</p>
        {#each opmlPreview.urls as url (url)}
          <p class="muted">{url}</p>
        {/each}
        <button
          type="button"
          disabled={busy || !opmlPreview.urls.length}
          onclick={() => void allowHosts(opmlPreview?.urls ?? [])}
          >Allow previewed feed hosts</button
        >
        <button
          class="primary"
          type="button"
          disabled={busy || !opmlPreview.urls.length}
          onclick={() => void importOpml()}>Import OPML feeds</button
        >
        <button type="button" disabled={busy} onclick={clearOpml}>Clear OPML preview</button>
      </div>
    {/if}
  </div>
  <div class="stack">
    <strong>Export and restore podcast progress</strong>
    <button type="button" disabled={busy} onclick={exportProgress}>Export podcast JSON</button>
    <label class="field"
      >Podcast progress JSON file <input
        type="file"
        accept=".json,application/json"
        disabled={busy}
        onchange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          void loadRestore(file);
        }}
      /></label
    >
    {#if restorePreview}
      <p class="muted">{restoreSummary}</p>
      <button class="primary" type="button" disabled={busy} onclick={() => void restoreProgress()}
        >Restore previewed podcast progress</button
      >
      <button type="button" disabled={busy} onclick={clearRestore}>Clear restore preview</button>
    {/if}
  </div>
  {#if note}<p role="status">{note}</p>{/if}
  {#each feeds as feed (feed.id)}
    <div class="stack">
      <strong>{feed.title} · {feed.episodes.length} episodes</strong>
      <p class="muted">{feed.url}</p>
      <button disabled={busy} onclick={() => void refreshFeed(feed.id)}>Refresh podcast feed</button
      >
      <button class="danger" disabled={busy} onclick={() => remove(feed.id)}
        >Remove podcast feed</button
      >
    </div>
  {/each}
  {#if options.length}
    <label class="field"
      >Podcast episode <select
        value={selectedKey}
        disabled={busy}
        onchange={(event) => {
          const [feedId, guid] = JSON.parse(event.currentTarget.value) as [string, string];
          selectedFeedId = feedId;
          selectedGuid = guid;
          resetSegmentEdit();
        }}
      >
        {#each options as option (option.key)}<option value={option.key}>{option.label}</option
          >{/each}
      </select></label
    >
  {/if}
  {#if selectedEpisode}
    <div class="stack">
      <strong>{selectedEpisode.title}</strong>
      <p class="muted">GUID {selectedEpisode.guid}</p>
      <p>
        Resume {selectedEpisode.positionSeconds}s · {selectedEpisode.finished
          ? 'Finished (explicit)'
          : 'Not finished'}
      </p>
      <button
        type="button"
        disabled={busy || selectedEpisode.positionSeconds === 0}
        onclick={() => void clearResume()}>Clear resume position</button
      >
      {#if selectedEpisode.segments.length}
        {#each selectedEpisode.segments as segment (segment.start + '-' + segment.end)}
          <div class="stack">
            <p class="muted">{segment.start}-{segment.end}s</p>
            <button
              type="button"
              disabled={busy}
              aria-label={'Edit segment ' + segment.start + '-' + segment.end + 's'}
              onclick={() => startSegmentEdit(segment)}
            >
              Edit
            </button>
            <button
              type="button"
              disabled={busy}
              aria-label={'Delete segment ' + segment.start + '-' + segment.end + 's'}
              onclick={() => void removeSegment(segment)}
            >
              Delete
            </button>
          </div>
        {/each}
      {:else}
        <p class="muted">No listened segments</p>
      {/if}
      {#if editingSegment && editingSegment.feedId === selectedFeedId && editingSegment.guid === selectedGuid}
        <form class="stack" onsubmit={saveSegmentEdit}>
          <p class="muted">
            Editing {editingSegment.expected.start}-{editingSegment.expected.end}s
          </p>
          <label class="field"
            >Edit segment start (seconds) <input
              type="number"
              min="0"
              max={PODCAST_MAX_SECONDS}
              step="1"
              required
              bind:value={editSegmentStart}
              disabled={busy}
            /></label
          >
          <label class="field"
            >Edit segment end (seconds) <input
              type="number"
              min="0"
              max={PODCAST_MAX_SECONDS}
              step="1"
              required
              bind:value={editSegmentEnd}
              disabled={busy}
            /></label
          >
          <button class="primary" type="submit" disabled={busy}>Save segment edit</button>
          <button type="button" disabled={busy} onclick={cancelSegmentEdit}
            >Cancel segment edit</button
          >
        </form>
      {/if}
      <form class="stack" onsubmit={savePosition}>
        <label class="field"
          >Resume position (seconds) <input
            type="number"
            min="0"
            max={PODCAST_MAX_SECONDS}
            step="1"
            required
            bind:value={position}
            disabled={busy}
          /></label
        >
        <button class="primary" type="submit" disabled={busy}>Save resume position</button>
      </form>
      <form class="stack" onsubmit={addSegment}>
        <label class="field"
          >Segment start (seconds) <input
            type="number"
            min="0"
            max={PODCAST_MAX_SECONDS}
            step="1"
            required
            bind:value={segmentStart}
            disabled={busy}
          /></label
        >
        <label class="field"
          >Segment end (seconds) <input
            type="number"
            min="0"
            max={PODCAST_MAX_SECONDS}
            step="1"
            required
            bind:value={segmentEnd}
            disabled={busy}
          /></label
        >
        <button class="primary" type="submit" disabled={busy}>Add listened segment</button>
      </form>
      <button disabled={busy || selectedEpisode.finished} onclick={() => void finish()}
        >Mark episode finished</button
      >
    </div>
  {/if}
</div>

<style>
p,
strong {
  overflow-wrap: anywhere;
}
</style>
