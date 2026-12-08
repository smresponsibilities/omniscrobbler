<script lang="ts">
import { browser } from 'wxt/browser';
import { applicationLedger, usesLedger } from '../../core/ledger/runtime';
import { onMount } from 'svelte';
import { connectedBackends } from '../../backends';
import { correctHistoryEntry } from '../../core/history';
import { get, onLocalChange, update } from '../../core/storage';
import { selectSession } from '../../core/tracker';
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
let activeSessionKey = $state<string | null>(null);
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
  activeSessionKey = selected?.[0] ?? null;
  session = selected?.[1] ?? null;
  history = recent;
  queued = jobs;
  queue = queueSummary(queued);
  void refreshDestinations();
}

async function refreshDestinations() {
  const connected = await connectedBackends().catch(() => []);
  destinations = connected.map((backend) => connectorLabel(backend.id));
}

async function cancelScrobble(id: string) {
  await cancelEvent(id);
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

/** Step the active session's episode or chapter and keep history in step (CS-077). */
async function stepSession(delta: number) {
  if (!session || !activeSessionKey) return;
  const key = activeSessionKey;
  const next: TrackerSession = { ...session };
  if (next.episode !== undefined) {
    next.episode = Math.max(1, next.episode + delta);
  } else if (next.chapter !== undefined) {
    next.chapter = Math.max(1, next.chapter + delta);
  } else {
    return;
  }
  await update('sessions', (current) => {
    const sessions = current ?? {};
    const latest = sessions[key];
    if (
      !latest ||
      latest.occurrenceId !== next.occurrenceId ||
      latest.startedAt !== next.startedAt
    ) {
      return sessions;
    }
    return { ...sessions, [key]: { ...latest, episode: next.episode, chapter: next.chapter } };
  });
  const match =
    usesLedger() && next.occurrenceId
      ? await (await applicationLedger()).getEvent(next.occurrenceId)
      : history.find((entry) => entry.id === next.occurrenceId);
  if (match) {
    await correctHistoryEntry(
      match.id,
      next.episode !== undefined
        ? { season: next.season, episode: next.episode }
        : { chapter: next.chapter },
    );
  }
  await refresh();
}

async function syncNow() {
  syncing = true;
  syncNote = null;
  try {
    await browser.runtime.sendMessage({ type: 'sync-now' });
    syncNote = 'Queue drained.';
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
  onStep={stepSession}
  onOpenOptions={(tab) => {
    if (tab) {
      void browser.tabs.create({ url: browser.runtime.getURL(`/options.html#${tab}`) });
    } else {
      void browser.runtime.openOptionsPage();
    }
  }}
>
  <Confirm />
  <DiagnosticPanel />
</PopupView>
