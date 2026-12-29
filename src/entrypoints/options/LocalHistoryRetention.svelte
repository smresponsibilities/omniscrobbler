<script lang="ts">
import { tick } from 'svelte';
import { applicationLedger } from '../../core/ledger/runtime';
import {
  historyOriginEstimate,
  type LocalHistoryPreview,
} from '../../core/local-history-retention';

let day = $state('');
let preview = $state.raw<LocalHistoryPreview | null>(null);
let usage = $state.raw<{ rows: number; origin?: { usage: number; quota: number } }>();
let busy = $state(false);
let notice = $state('');
let error = $state('');
let previewButton = $state<HTMLButtonElement>();

function bytes(value: number) {
  if (value < 1024) return value + ' B';
  if (value < 1024 ** 2) return (value / 1024).toFixed(1) + ' KiB';
  if (value < 1024 ** 3) return (value / 1024 ** 2).toFixed(1) + ' MiB';
  return (value / 1024 ** 3).toFixed(1) + ' GiB';
}

async function loadUsage() {
  if (busy) return;
  busy = true;
  error = '';
  try {
    const ledger = await applicationLedger();
    const [rows, origin] = await Promise.all([
      ledger.historyCount(),
      historyOriginEstimate(navigator.storage),
    ]);
    usage = { rows, origin };
  } catch {
    error = 'Could not read History storage. Nothing changed.';
  } finally {
    busy = false;
  }
}

async function inspect() {
  if (busy || !day) return;
  busy = true;
  preview = null;
  notice = '';
  error = '';
  try {
    preview = await (await applicationLedger()).previewLocalHistoryRetention(day);
  } catch {
    error =
      'Could not preview History cleanup. Choose a valid cutoff date in 1970 or later and try again.';
  } finally {
    busy = false;
  }
}

async function remove() {
  const plan = preview;
  if (busy || !plan?.items.length || plan.day !== day) return;
  busy = true;
  preview = null;
  notice = '';
  error = '';
  try {
    const ledger = await applicationLedger();
    const removed = await ledger.commitLocalHistoryRetention(plan);
    if (removed === null) {
      error = 'History changed after preview. Nothing was deleted. Review a new preview.';
    } else {
      notice =
        removed === 1
          ? 'Deleted 1 local History entry.'
          : 'Deleted ' + removed + ' local History entries.';
    }
  } catch {
    error = 'Could not complete History cleanup. Review a new preview before trying again.';
  } finally {
    busy = false;
  }
  if (!error) await loadUsage();
  await tick();
  previewButton?.focus();
}
</script>

<details class="card">
  <summary>Local History storage and cleanup</summary>
  <p class="muted">
    Review old completed local captures and manual entries. In-progress activity, provider history
    and queued deliveries are left alone. Nothing is deleted automatically.
  </p>
  <button disabled={busy} onclick={loadUsage}>Check History storage</button>
  {#if usage}
    <p>{usage.rows.toLocaleString()} History entries.</p>
    {#if usage.origin}
      <p class="muted">
        Browser estimate for this extension: {bytes(usage.origin.usage)} used of {bytes(
          usage.origin.quota,
        )}. This is not a History-only measurement.
      </p>
    {:else}
      <p class="muted">This browser did not provide an extension storage estimate.</p>
    {/if}
  {/if}
  <label class="field">
    Keep local History from this date onward
    <input
      type="date"
      min="1970-01-01"
      bind:value={day}
      disabled={busy}
      onchange={() => (preview = null)}
    />
  </label>
  <p class="muted">Captures use UTC dates. Manual entries use their saved calendar dates.</p>
  <button bind:this={previewButton} disabled={busy || !day} onclick={inspect}
    >Preview local History cleanup</button
  >
  {#if preview && preview.day === day}
    <p role="status">
      {preview.items.length} of {preview.total.toLocaleString()} History entries in this preview.
      {#if preview.items.length}About {bytes(preview.bytes)} as JSON, not space reclaimed.{/if}
      {#if preview.more}More eligible entries remain. Review another batch separately.{/if}
    </p>
    {#if preview.items.length}
      <ul aria-label="Reviewed local History entries">
        {#each preview.items as item (item.id)}
          <li>
            <span>{item.title}</span> <time datetime={item.date}>{item.date}</time>
            <span class="muted">{item.source === 'manual' ? 'Manual' : 'Local capture'}</span>
          </li>
        {/each}
      </ul>
      <p>
        Deletion is permanent on this device. Use Backup below first if you might need these
        entries.
      </p>
      <button class="danger" disabled={busy} onclick={remove}
        >Permanently delete previewed entries</button
      >
    {/if}
  {/if}
  {#if error}<p role="alert">{error}</p>{/if}
  {#if notice}<p role="status">{notice}</p>{/if}
</details>

<style>
ul {
  max-block-size: 14rem;
  overflow: auto;
  overflow-wrap: anywhere;
}
li {
  padding-block: 0.25rem;
}
</style>
