<script lang="ts">
import { browser } from 'wxt/browser';
import { onMount } from 'svelte';
import { onLocalChange } from '../core/storage';
import type { TriageAction, TriagePage, TriageRow } from '../core/triage/triage-contract';
import type { ReconciliationConflict } from '../core/sync/reconcile-contract';

let rows = $state<readonly TriageRow[]>([]);
let conflicts = $state<readonly ReconciliationConflict[]>([]);
let next = $state<string | undefined>();
let busy = $state(false);
let message = $state('');
let version = 0;

async function load(after?: string) {
  const current = ++version;
  try {
    const page: TriagePage | undefined = await browser.runtime.sendMessage({
      type: 'triage-list',
      after,
    });
    if (current !== version) return;
    if (!page || !Array.isArray(page.rows)) throw new Error('Triage unavailable');
    rows = page.rows;
    next = page.next;
    conflicts = [];
    const pending = await browser.runtime.sendMessage({ type: 'triage-reconciliation-conflicts' });
    if (current === version) conflicts = Array.isArray(pending) ? pending : [];
  } catch {
    if (current === version) message = 'Unable to read uncertain receipts. Refresh and try again.';
  }
}

async function act(row: TriageRow, action: TriageAction) {
  if (busy) return;
  if (
    action === 'retry_once' &&
    !window.confirm(
      'Check the destination first. Delivery may already have succeeded; retrying once may duplicate it. Continue?',
    )
  )
    return;
  busy = true;
  message = '';
  try {
    const result = await browser.runtime.sendMessage({
      type: 'triage-apply',
      request: {
        target: { ...row.target },
        action,
        acknowledgeDuplicateRisk: action === 'retry_once',
      },
    });
    message =
      result?.status === 'retried'
        ? 'Manual retry: ' + result.outcome
        : result?.status === 'confirmed'
          ? 'Receipt confirmed.'
          : result?.status === 'dismissed'
            ? 'Receipt dismissed; original uncertainty retained.'
            : 'Action blocked or stale; no retry scheduled.';
  } catch {
    message = 'Action could not be confirmed. Refresh before trying again.';
  } finally {
    busy = false;
    await load();
  }
}

onMount(() => {
  void load();
  const unsubscribe = onLocalChange(() => {
    if (!busy) void load();
  });
  return () => {
    version++;
    unsubscribe();
  };
});
</script>

<section aria-label="Uncertain delivery triage">
  <h2>Uncertain delivery triage</h2>
  <p>
    Check your destination before confirming or retrying a receipt. Dismiss keeps the original
    evidence.
  </p>
  <button onclick={() => void load()} disabled={busy}>Refresh receipts</button>
  {#if message}<p role="status">{message}</p>{/if}
  {#each rows as row (row.target.version)}
    <div aria-label={'Receipt ' + row.target.eventId + ' ' + row.target.destinationId}>
      <p>
        {row.target.destinationId} · {new Date(row.outcomeAt).toLocaleString()} · {row.target
          .eventId}
      </p>
      <button disabled={busy} onclick={() => void act(row, 'confirm')}>Confirm</button>
      <button disabled={busy || !row.retryAllowed} onclick={() => void act(row, 'retry_once')}
        >Retry Once</button
      >
      <button disabled={busy} onclick={() => void act(row, 'dismiss')}>Dismiss</button>
    </div>
  {:else}
    <p>No uncertain receipts to review.</p>
  {/each}
  {#if next}<button disabled={busy} onclick={() => void load(next)}>Next receipts</button>{/if}
  <h3>AniList reconciliation conflicts</h3>
  <p>Review divergent progress in AniList. No automatic remote changes are made.</p>
  {#each conflicts as conflict (conflict.identity)}
    <div>
      <p>Media {conflict.identity} · {new Date(conflict.observedAt).toLocaleString()}</p>
      <p>
        Previous: {conflict.base.position} · Local: {conflict.local.position} · Remote:
        {conflict.remote.deleted ? 'Removed' : conflict.remote.position}
      </p>
    </div>
  {:else}
    <p>No reconciliation conflicts to review.</p>
  {/each}
</section>
