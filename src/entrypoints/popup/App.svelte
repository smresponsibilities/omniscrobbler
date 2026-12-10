<script lang="ts">
import { browser } from 'wxt/browser';
import { applicationLedger, usesLedger } from '../../core/ledger/runtime';
import { onMount } from 'svelte';
import { connectedBackends } from '../../backends';
import { blockTitle } from '../../core/blocklist';
import { correctHistoryEntry, requestStartReview } from '../../core/history';
import { get, onLocalChange } from '../../core/storage';
import { requestLocalReread, selectSession } from '../../core/tracker';
import { isTrackingAllowed } from '../../core/site-registration';
import {
  cancelEvent,
  hasTakenDelivery,
  queueSummary,
  queuedEvents,
  type QueueSummary,
} from '../../core/queue';
import { disableSite, enableSite, originPattern, trackedSites } from '../../core/site-toggle';
import { connectorLabel } from '../../ui/connector-groups';
import { matchPattern } from '../../connectors';
import type { ScrobbleEvent, TrackerSession } from '../../types';
import Confirm from './Confirm.svelte';
import DiagnosticPanel from '../../ui/DiagnosticPanel.svelte';
import PopupView from './PopupView.svelte';

/**
 * The popup's container: reads storage and the active tab, and hands the results to
 * `PopupView`. All the markup and every decision it makes about wording live in the view, so
 * nothing here has to be rendered to be tested.
 */
let session = $state<TrackerSession | null>(null);
let history = $state<ScrobbleEvent[]>([]);
let queued = $state<ScrobbleEvent[]>([]);
let queue = $state<QueueSummary>({ pending: 0, failed: 0 });
let destinations = $state<string[]>([]);
let tabUrl = $state<string | null>(null);
let matchingPatterns = $state<string[]>([]);
let pattern = $state<string | null>(null);
let tracked = $state(false);
let toggleNote = $state<string | null>(null);
let syncing = $state(false);
let syncNote = $state<string | null>(null);

const pendingScrobbles = $derived(
  queued.filter((e) => e.status === 'queued' && !hasTakenDelivery(e)),
);

let refreshVersion = 0;
async function refresh() {
  const version = ++refreshVersion;
  const [active] = await browser.tabs.query({ active: true, currentWindow: true });
  const selected =
    active?.id !== undefined && active.url
      ? selectSession((await get('sessions')) ?? {}, active.id, active.url)
      : undefined;
  const recent = usesLedger()
    ? await (await applicationLedger()).historyPage(20)
    : ((await get('history')) ?? []);
  const jobs = await queuedEvents();
  if (version !== refreshVersion) return;
  session = selected?.[1] ?? null;
  const corrected = recent.find((row) => row.id === session?.occurrenceId && row.corrected);
  if (session && corrected) {
    session = {
      ...session,
      season: corrected.state.season,
      episode: corrected.state.episode,
      chapter: corrected.state.chapter,
    };
  }
  history = recent;
  queued = jobs;
  queue = queueSummary(queued);
  void refreshDestinations();
}

async function refreshDestinations() {
  const connected = await connectedBackends().catch(() => []);
  destinations = connected.map((backend) => connectorLabel(backend.id));
}

async function reviewCurrentTitle(id: string, title: string) {
  try {
    toggleNote = (await requestStartReview(id, title))
      ? 'Title saved. Confirm the match before delivery when this item completes.'
      : 'This capture can no longer be edited before delivery.';
  } catch {
    toggleNote = 'Unable to save the title for review.';
  }
  await refresh();
}

async function cancelScrobble(id: string) {
  try {
    toggleNote = (await cancelEvent(id))
      ? 'Capture cancelled.'
      : 'Cannot cancel this capture. It may already be delivered or in progress.';
  } catch {
    toggleNote = 'Unable to cancel this capture.';
  }
  await refresh();
}

onMount(() => {
  void (async () => {
    await refresh();
    // The popup lives above the page; the active tab's origin drives the toggle.
    const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
    if (tab?.url) {
      tabUrl = tab.url;
      try {
        pattern = originPattern(tab.url);
        const sites = await trackedSites();
        matchingPatterns = sites.filter((s) => s === pattern || matchPattern(s, tab.url!));
        tracked = matchingPatterns.length > 0;
      } catch {
        // An unparseable tab url (chrome://, about:) simply has no site to track.
        pattern = null;
        matchingPatterns = [];
      }
    }
  })();
  // Registered synchronously, and removed when the popup unmounts, so no stale handler keeps
  // reading storage after the popup is gone.
  return onLocalChange(refresh);
});

async function setTracked(next: boolean) {
  if (!pattern) return;
  // A local copy keeps TS narrowing past the await points; `pattern` is a state proxy.
  const current = pattern;
  toggleNote = null;
  if (next) {
    // Chrome closes the ephemeral popup when permissions.request() runs without a page
    // gesture, dropping the prompt. When the origin is not yet granted, hand off to the
    // options page's ?grant= banner instead, which runs inside a real user click.
    const alreadyGranted = await browser.permissions
      .contains({ origins: [current] })
      .catch(() => false);
    if (!alreadyGranted && typeof window !== 'undefined') {
      const url = browser.runtime.getURL(
        `/options.html?grant=${encodeURIComponent(current)}#sites`,
      );
      await browser.tabs.create({ url }).catch(() => {});
      window.close();
      return;
    }
    tracked = await enableSite(current);
    if (tracked && tabUrl) {
      const sites = await trackedSites();
      matchingPatterns = sites.filter((s) => s === current || matchPattern(s, tabUrl!));
    }
    if (!tracked) toggleNote = 'Permission denied, nothing is tracked on this site.';
  } else {
    const targets = matchingPatterns.length > 0 ? matchingPatterns : [current];
    for (const target of targets) {
      await disableSite(target);
    }
    matchingPatterns = [];
    tracked = false;
  }
}

/** Edit only a recorded occurrence. Never mutate the live tracker's identity or coverage. */
async function stepSession(delta: number) {
  const id = session?.occurrenceId;
  if (!id || !session?.scrobbled) return;
  const entry = usesLedger()
    ? await (await applicationLedger()).getEvent(id)
    : history.find((row) => row.id === id);
  if (!entry) return;
  try {
    const correction =
      entry.state.episode !== undefined
        ? { episode: Math.max(0, entry.state.episode + delta) }
        : entry.state.chapter !== undefined
          ? { chapter: Math.max(0, entry.state.chapter + delta) }
          : null;
    if (correction && !(await correctHistoryEntry(id, correction))) {
      toggleNote = 'This occurrence cannot be edited while delivery is unresolved.';
    }
  } catch {
    toggleNote = 'Unable to edit this occurrence.';
  }
  await refresh();
}

async function rereadChapter(id: string) {
  try {
    const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
    const accepted =
      tab?.id !== undefined &&
      !!tab.url &&
      (await requestLocalReread(tab.id, tab.url, id, () => isTrackingAllowed(tab.url!)));
    toggleNote = accepted
      ? 'Local reread requested. Keep reading to record a new occurrence.'
      : 'This chapter is no longer eligible for a reread.';
  } catch {
    toggleNote = 'Unable to request a local reread.';
  }
  await refresh();
}

async function blockFutureTitle(title: string) {
  try {
    await blockTitle(title);
    toggleNote = 'Future title matches blocked. Manage the blocklist in Preferences.';
  } catch {
    toggleNote = 'Unable to block this title.';
  }
}

async function syncNow() {
  syncing = true;
  syncNote = null;
  try {
    await browser.runtime.sendMessage({ type: 'sync-now' });
    syncNote = 'Sync requested. Delivery status is shown below.';
  } catch {
    syncNote = 'Background worker was asleep; it will retry on the next alarm.';
  } finally {
    syncing = false;
    await refresh();
  }
}
</script>

<PopupView
  {session}
  {history}
  {queue}
  pendingEvents={pendingScrobbles}
  {pattern}
  {tracked}
  {destinations}
  {toggleNote}
  {syncing}
  {syncNote}
  onToggle={setTracked}
  onSync={syncNow}
  onCancel={cancelScrobble}
  onReviewTitle={reviewCurrentTitle}
  onBlockTitle={blockFutureTitle}
  onReread={rereadChapter}
  onStep={session?.scrobbled ? stepSession : undefined}
  onOpenOptions={(tab) => {
    if (tab) {
      void browser.tabs.create({ url: browser.runtime.getURL(`/options.html#${tab}`) });
    } else {
      void browser.runtime.openOptionsPage();
    }
  }}
>
  <Confirm />
  <details class="card">
    <summary>Troubleshoot tracking</summary>
    <DiagnosticPanel />
  </details>
</PopupView>
