<script lang="ts">
import { onMount, tick } from 'svelte';
import {
  queueHistoryDestinationRetry,
  reviewHistoryDeliveryRetry,
  type HistoryRetryReview,
  type HistoryRetryTarget,
} from '../../core/history-destination-retry';

let { id }: { id: string } = $props();

const names: Record<string, string> = {
  simkl: 'Simkl',
  trakt: 'Trakt',
  anilist: 'AniList',
  mal: 'MyAnimeList',
  webhook: 'Webhook',
  kitsu: 'Kitsu',
  neodb: 'NeoDB',
  hardcover: 'Hardcover',
  kosync: 'KOReader Sync',
  ryot: 'Ryot',
};
const name = (destinationId: string) =>
  Object.hasOwn(names, destinationId) ? names[destinationId] : destinationId;

let reviewed = $state<HistoryRetryReview | null>();
let loadFailed = $state(false);
let busy = $state(false);
let notice = $state('');
let status = $state<HTMLParagraphElement>();
let version = 0;

async function load() {
  const expected = ++version;
  reviewed = undefined;
  loadFailed = false;
  try {
    const value = await reviewHistoryDeliveryRetry(id);
    if (version === expected) reviewed = value;
  } catch {
    if (version === expected) loadFailed = true;
  }
}

async function retry(target: HistoryRetryTarget) {
  if (busy) return;
  busy = true;
  const expected = version;
  try {
    const queued = await queueHistoryDestinationRetry(id, target);
    if (version !== expected) return;
    notice = queued
      ? 'Retry queued for ' +
        name(target.destinationId) +
        '. Only the original account can send it.'
      : 'That receipt or History entry changed. Nothing was queued.';
    // The normal queue check can honor existing consent, account and server limits.
    // Do not issue the broad sync-now control from this targeted action.
    await load();
    await tick();
    status?.focus();
  } catch {
    if (version === expected) notice = 'Unable to queue this retry. Try again.';
  } finally {
    busy = false;
  }
}

onMount(() => {
  void load();
  return () => {
    version++;
  };
});
</script>

<section class="retry-review" aria-label="Delivery retry review">
  <h3>Delivery retry review</h3>
  <p>Choose one failed destination. Successful and uncertain receipts stay unchanged.</p>
  <p role="status" tabindex="-1" bind:this={status}>{notice}</p>
  {#if loadFailed || reviewed === null}
    <p>Delivery receipts could not be reviewed safely.</p>
    <button class="ghost" onclick={load} disabled={busy}>Reload delivery receipts</button>
  {:else if reviewed === undefined}
    <p>Reading delivery receipts…</p>
  {:else}
    <div class="retry-actions">
      {#each reviewed.targets as target (target.destinationId)}
        <button class="ghost" disabled={busy} onclick={() => retry(target)}
          >Queue retry for {name(target.destinationId)}</button
        >
      {/each}
    </div>
    {#if reviewed.targets.length === 0}
      <p>No failed destination is eligible for a History retry.</p>
    {/if}
    {#if reviewed.uncertain}
      <p>
        For an uncertain outcome, check the service first, then use Accounts → Uncertain delivery
        triage.
      </p>
    {/if}
    {#if reviewed.held}
      <p>
        Older, backfill or unbound receipts aren’t retried here because their original delivery
        scope cannot be verified.
      </p>
    {/if}
  {/if}
</section>

<style>
.retry-review {
  flex: 1 0 100%;
  display: grid;
  gap: 0.4rem;
}
.retry-review h3,
.retry-review p {
  margin: 0;
}
.retry-review p:empty {
  display: none;
}
.retry-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.45rem;
}
</style>
