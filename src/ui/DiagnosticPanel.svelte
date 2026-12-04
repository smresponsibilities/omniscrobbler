<script lang="ts">
import { browser } from 'wxt/browser';
import { onMount } from 'svelte';
import type { DestinationTrace } from '../core/hardening/hardening-contract';
import type { DiagnosticRecord } from '../core/triage/triage-contract';

let tabs = $state<{ id: number; origin: string }[]>([]);
let selected = $state<number | undefined>();
let records = $state<readonly DiagnosticRecord[]>([]);
let destination = $state<readonly DestinationTrace[]>([]);
let error = $state('');
let version = 0;

async function refresh() {
  const current = ++version;
  records = [];
  destination = [];
  error = '';
  if (selected === undefined) return;
  try {
    const result = await browser.runtime.sendMessage({ type: 'triage-inspect', tabId: selected });
    if (current !== version) return;
    if (!Array.isArray(result)) throw new Error('Inspector unavailable');
    records = result;
    const traces = await browser.runtime.sendMessage({
      type: 'triage-destination-inspect',
      tabId: selected,
    });
    if (current !== version) return;
    if (Array.isArray(traces)) destination = traces;
  } catch {
    if (current === version) error = 'Unable to read local diagnostics.';
  }
}

onMount(() => {
  void (async () => {
    const open = await browser.tabs.query({});
    tabs = open.flatMap((tab) => {
      try {
        const url = new URL(tab.url ?? '');
        return tab.id !== undefined && ['https:', 'http:'].includes(url.protocol)
          ? [{ id: tab.id, origin: url.origin }]
          : [];
      } catch {
        return [];
      }
    });
    selected = open.find((tab) => tab.active && tabs.some((row) => row.id === tab.id))?.id;
    await refresh();
  })().catch(() => {
    error = 'Unable to list open tabs.';
  });
  return () => {
    version++;
  };
});
</script>

<section aria-label="Why Didn't This Scrobble?">
  <h2>Why Didn't This Scrobble?</h2>
  <label>
    Inspect tab
    <select bind:value={selected} onchange={() => void refresh()}>
      <option value={undefined}>Select a tab</option>
      {#each tabs as tab (tab.id)}
        <option value={tab.id}>{tab.origin} (tab {tab.id})</option>
      {/each}
    </select>
  </label>
  <button onclick={() => void refresh()}>Refresh diagnostics</button>
  {#if error}<p role="alert">{error}</p>{/if}
  {#if records.length || destination.length}
    <ul>
      {#each records as record}
        <li>
          {record.reason.replaceAll('-', ' ')} — {new Date(record.observedAt).toLocaleTimeString()}
        </li>
      {/each}
      {#each destination as trace}
        <li>
          {trace.destinationId} — {trace.evidence.stage}:
          {JSON.stringify(trace.evidence)} — {new Date(trace.observedAt).toLocaleTimeString()}
        </li>
      {/each}
    </ul>
  {:else}
    <p>No recent diagnostic decisions for this tab.</p>
  {/if}
</section>
