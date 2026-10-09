<script lang="ts">
import { browser } from 'wxt/browser';
import { onMount } from 'svelte';
import { get, onLocalChange } from '../../core/storage';
import { cancelEvent, queueSummary, queuedEvents, type QueueSummary } from '../../core/queue';
import { disableSite, enableSite, originPattern, trackedSites } from '../../core/site-toggle';
import type { ScrobbleEvent, TrackerSession } from '../../types';
import Confirm from './Confirm.svelte';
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
let pattern = $state<string | null>(null);
let tracked = $state(false);
let toggleNote = $state<string | null>(null);
let syncing = $state(false);
let syncNote = $state<string | null>(null);

const pendingScrobbles = $derived(
  queued.filter((e) => e.status === 'queued' && !Object.values(e.delivered).includes('ok')),
);

async function refresh() {
  session = (await get('session')) ?? null;
  history = (await get('history')) ?? [];
  queued = await queuedEvents();
  queue = queueSummary(queued);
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
      try {
        pattern = originPattern(tab.url);
        tracked = (await trackedSites()).includes(pattern);
      } catch {
        // An unparseable tab url (chrome://, about:) simply has no site to track.
        pattern = null;
      }
    }
  })();
  // Registered synchronously, and removed when the popup unmounts, so no stale handler keeps
  // reading storage after the popup is gone.
  return onLocalChange(refresh);
});

async function setTracked(next: boolean) {
  if (!pattern) return;
  toggleNote = null;
  if (next) {
    tracked = await enableSite(pattern);
    if (!tracked) toggleNote = 'Permission denied — nothing is tracked on this site.';
  } else {
    await disableSite(pattern);
    tracked = false;
  }
}

async function syncNow() {
  syncing = true;
  syncNote = null;
  try {
    await browser.runtime.sendMessage({ type: 'sync-now' });
    syncNote = 'Queue drained.';
  } catch {
    syncNote = 'Background worker was asleep — it will retry on the next alarm.';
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
  {toggleNote}
  {syncing}
  {syncNote}
  onToggle={setTracked}
  onSync={syncNow}
  onCancel={cancelScrobble}
  onOpenOptions={() => browser.runtime.openOptionsPage()}
>
  <Confirm />
</PopupView>
