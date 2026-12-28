<script lang="ts">
import { browser } from 'wxt/browser';
import type { HistoryEditReview } from '../../core/ledger/ledger';
import { applicationLedger, usesLedger } from '../../core/ledger/runtime';
import { onMount } from 'svelte';
import { startTitleReviewToken } from '../../core/start-title-review';
import { connectedBackends } from '../../backends';
import { blockTitle } from '../../core/blocklist';
import {
  correctHistoryEntry,
  HistoryEditChanged,
  requestStartReview,
  reviewHistoryEdit,
} from '../../core/history';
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
import { sourceMediaKey } from '../../core/media-identity';
import type { ScrobbleEvent, TrackerSession } from '../../types';
import type { PopupReadState } from '../../ui/popup-read-state';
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
let pendingScrobbles = $state<ScrobbleEvent[]>([]);
let cancelBasis = $state<Record<string, string>>({});
let queue = $state<QueueSummary>({ pending: 0, failed: 0 });
let destinations = $state<string[]>([]);
let matchingPatterns = $state<string[]>([]);
let pattern = $state<string | null>(null);
let tracked = $state(false);
let siteStatus = $state<PopupReadState>('loading');
let historyStatus = $state<PopupReadState>('loading');
let trackedSiteCount = $state(0);
const visibleSession = $derived(tracked && siteStatus === 'ready' ? session : null);
let toggleNote = $state<string | null>(null);
let actionBusy = $state(false);
let syncing = $state(false);
let syncNote = $state<string | null>(null);

let refreshVersion = 0;
async function refresh() {
  const version = ++refreshVersion;
  try {
    const [active] = await browser.tabs.query({ active: true, currentWindow: true });
    const selected =
      active?.id !== undefined && active.url
        ? selectSession((await get('sessions')) ?? {}, active.id, active.url)
        : undefined;
    const ledger = usesLedger() ? await applicationLedger() : undefined;
    const recent = ledger ? await ledger.historyPage(20) : ((await get('history')) ?? []);
    const jobs = await queuedEvents();
    const scheduled = jobs.filter((row) => row.status === 'queued' && !hasTakenDelivery(row));
    const activeId = selected?.[1].occurrenceId;
    const ids = [...new Set([...scheduled.map(({ id }) => id), ...(activeId ? [activeId] : [])])];
    const reviews = new Map<string, HistoryEditReview>();
    if (ledger) {
      for (let start = 0; start < ids.length; start += 100) {
        if (version !== refreshVersion) return;
        for (const review of await ledger.reviewHistoryEdits(ids.slice(start, start + 100))) {
          reviews.set(review.entry.id, review);
        }
      }
    }
    if (version !== refreshVersion) return;
    const reviewed = Object.fromEntries(
      scheduled.flatMap((shown) => {
        const review = reviews.get(shown.id);
        return review &&
          !review.hasArchivedReceipts &&
          JSON.stringify(review.entry) === JSON.stringify(shown)
          ? [[shown.id, review.basis]]
          : [];
      }),
    );
    const activeReview = activeId ? reviews.get(activeId) : undefined;
    const visibleStart = recent.find((row) => row.id === activeId);
    const currentSource = activeReview && sourceMediaKey(activeReview.entry.state);
    // A start button may not silently switch to cancelling a newer queued confirmation.
    if (
      activeId &&
      activeReview?.entry.startedOnly &&
      activeReview.entry.status === 'pending' &&
      !activeReview.hasArchivedReceipts &&
      (selected?.[1].url === activeReview.entry.state.url ||
        (currentSource && selected && currentSource === sourceMediaKey(selected[1]))) &&
      selected?.[1].rawTitle === activeReview.entry.state.rawTitle &&
      JSON.stringify(visibleStart) === JSON.stringify(activeReview.entry)
    ) {
      reviewed[activeId] = activeReview.basis;
    }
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
    pendingScrobbles = scheduled;
    cancelBasis = reviewed;
    queue = queueSummary(jobs);
    historyStatus = 'ready';
    void refreshDestinations(version);
  } catch {
    if (version === refreshVersion) historyStatus = 'error';
  }
}

async function refreshDestinations(version: number) {
  const connected = await connectedBackends().catch(() => []);
  if (version === refreshVersion)
    destinations = connected.map((backend) => connectorLabel(backend.id));
}

async function captureAction(action: () => Promise<void>, failure: string) {
  if (actionBusy || syncing) return;
  actionBusy = true;
  toggleNote = null;
  try {
    await action();
  } catch {
    toggleNote = failure;
  } finally {
    await refresh();
    actionBusy = false;
  }
}

async function reviewCurrentTitle(id: string, title: string, shown: string): Promise<boolean> {
  let saved = false;
  await captureAction(async () => {
    saved = Boolean(await requestStartReview(id, title, await startTitleReviewToken(shown)));
    toggleNote = saved
      ? 'Title saved. Confirm the match before delivery when this item completes.'
      : 'This title review changed or is no longer editable. Review the current title before saving.';
  }, 'Unable to save the title for review.');
  return saved;
}

async function cancelScrobble(id: string, basis: string) {
  if (typeof basis !== 'string' || !basis) return;
  await captureAction(async () => {
    toggleNote = (await cancelEvent(id, basis))
      ? 'Capture cancelled.'
      : 'This capture or its delivery changed. Nothing was cancelled. Check the current status.';
  }, 'Unable to cancel this capture.');
}

let siteVersion = 0;
let siteDisposed = false;
async function refreshSite() {
  const version = ++siteVersion;
  siteStatus = 'loading';
  try {
    const [[active], sites] = await Promise.all([
      browser.tabs.query({ active: true, currentWindow: true }),
      trackedSites(),
    ]);
    const url = active?.url ?? null;
    let normalized: string | null = null;
    if (url) {
      try {
        normalized = originPattern(url);
      } catch {
        /* Not a web page. */
      }
    }
    const scopes =
      normalized && url
        ? sites.filter((site) => site === normalized || matchPattern(site, url))
        : [];
    if (siteDisposed || version !== siteVersion) return;
    pattern = normalized;
    matchingPatterns = scopes;
    tracked = scopes.length > 0;
    trackedSiteCount = sites.length;
    siteStatus = 'ready';
  } catch {
    if (siteDisposed || version !== siteVersion) return;
    pattern = null;
    matchingPatterns = [];
    tracked = false;
    siteStatus = 'error';
  }
}

function retryRead() {
  if (historyStatus === 'error') historyStatus = 'loading';
  void refresh();
  void refreshSite();
}

onMount(() => {
  retryRead();
  const unsubscribe = onLocalChange(refresh);
  const accessChanged = () => void refreshSite();
  const unsubscribeAccess = onLocalChange(accessChanged, (key) => key === 'trackedSiteIntent');
  browser.permissions.onAdded?.addListener(accessChanged);
  browser.permissions.onRemoved?.addListener(accessChanged);
  return () => {
    siteDisposed = true;
    siteVersion++;
    refreshVersion++;
    unsubscribe();
    unsubscribeAccess();
    browser.permissions.onAdded?.removeListener(accessChanged);
    browser.permissions.onRemoved?.removeListener(accessChanged);
  };
});

async function setTracked(next: boolean) {
  if (!pattern || siteStatus !== 'ready' || actionBusy || syncing) return;
  actionBusy = true;
  try {
    await changeTracking(next);
  } catch {
    toggleNote = 'Unable to change site tracking. Check Sites before retrying.';
  } finally {
    await refreshSite();
    actionBusy = false;
  }
}

async function changeTracking(next: boolean) {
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
      await browser.tabs.create({ url });
      window.close();
      return;
    }
    if (!(await enableSite(current))) {
      toggleNote = 'Permission denied, nothing is tracked on this site.';
    }
  } else {
    const targets = matchingPatterns.length > 0 ? matchingPatterns : [current];
    for (const target of targets) {
      await disableSite(target);
    }
  }
}

/** Edit only a recorded occurrence. Never mutate the live tracker's identity or coverage. */
async function stepSession(delta: number) {
  const observed = visibleSession;
  const id = observed?.occurrenceId;
  if (!id || !observed?.scrobbled) return;
  const snapshot = [observed.season, observed.episode, observed.chapter];
  const changed = 'History or delivery changed. Nothing was edited. Review the current position.';
  await captureAction(async () => {
    const review = await reviewHistoryEdit(id);
    if (!review) {
      toggleNote = 'This occurrence is no longer available.';
      return;
    }
    const { season, episode, chapter } = review.entry.state;
    if (snapshot.some((unit, index) => unit !== [season, episode, chapter][index])) {
      toggleNote = changed;
      return;
    }
    const correction =
      episode !== undefined
        ? { episode: Math.max(0, episode + delta) }
        : chapter !== undefined
          ? { chapter: Math.max(0, chapter + delta) }
          : null;
    try {
      if (correction && !(await correctHistoryEntry(id, correction, review))) {
        toggleNote = 'This occurrence cannot be edited while delivery is unresolved.';
      }
    } catch (cause) {
      if (cause instanceof HistoryEditChanged) toggleNote = changed;
      else throw cause;
    }
  }, 'Unable to edit this occurrence.');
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
  await captureAction(async () => {
    await blockTitle(title);
    toggleNote = 'Future title matches blocked. Manage the blocklist in Preferences.';
  }, 'Unable to block this title.');
}

async function syncNow() {
  if (syncing || actionBusy) return;
  syncing = true;
  syncNote = null;
  try {
    await browser.runtime.sendMessage({ type: 'sync-now' });
    syncNote = 'Sync requested. Delivery status is shown below.';
  } catch {
    syncNote = 'Background worker was asleep; it will retry on the next alarm.';
  } finally {
    await refresh();
    syncing = false;
  }
}
</script>

<PopupView
  session={visibleSession}
  {history}
  {queue}
  pendingEvents={pendingScrobbles}
  {cancelBasis}
  {pattern}
  {tracked}
  {siteStatus}
  {historyStatus}
  {trackedSiteCount}
  {destinations}
  {toggleNote}
  {actionBusy}
  {syncing}
  {syncNote}
  onToggle={setTracked}
  onRetry={retryRead}
  onSync={syncNow}
  onCancel={cancelScrobble}
  onReviewTitle={reviewCurrentTitle}
  onBlockTitle={blockFutureTitle}
  onReread={rereadChapter}
  onStep={visibleSession?.scrobbled ? stepSession : undefined}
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
