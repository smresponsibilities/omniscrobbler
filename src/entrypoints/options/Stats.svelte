<script lang="ts">
import { onMount } from 'svelte';
import { browser } from 'wxt/browser';
import { get } from '../../core/storage';
import type { ScrobbleEvent } from '../../types';
import {
  weeklyCounts,
  monthlyCounts,
  topTitles,
  dailyCounts,
  type WeekCount,
  type MonthCount,
  type TitleCount,
  type DayCount,
} from './stats';

let events = $state<ScrobbleEvent[]>([]);
let weekly = $derived<WeekCount[]>(weeklyCounts(events, 12));
let monthly = $derived<MonthCount[]>(monthlyCounts(events, 12));
let top = $derived<TitleCount[]>(topTitles(events, 10));
let daily = $derived<DayCount[]>(dailyCounts(events, 84));

onMount(async () => {
  await refresh();
  browser.storage.onChanged.addListener((_changes, area) => {
    if (area === 'local') void refresh();
  });
});

async function refresh() {
  events = (await get('history')) ?? [];
}
</script>

<main class="stats-page">
  <h1>Stats</h1>

  <section class="weekly">
    <h2>Weekly Activity</h2>
    <svg width="600" height="200" aria-label="Weekly activity chart">
      {#each weekly as entry}
        <title>{entry.weekStart}: {entry.count}</title>
      {/each}
    </svg>
    <p class="meta">last 12 weeks</p>
  </section>

  <section class="monthly">
    <h2>Monthly Activity</h2>
    <svg width="600" height="200" aria-label="Monthly activity chart">
      {#each monthly as entry}
        <title>{entry.month}: {entry.count}</title>
      {/each}
    </svg>
    <p class="meta">last 12 months</p>
  </section>

  <section class="top-titles">
    <h2>Top Titles</h2>
    <ul>
      {#each top as entry}
        <li>
          <span>{entry.title}</span>
          <span class="meta">{entry.count} scrobbles</span>
        </li>
      {/each}
    </ul>
    {#if top.length === 0}
      <p class="empty">No scrobbles yet.</p>
    {/if}
  </section>

  <section class="calendar-heatmap">
    <h2>Calendar Heatmap</h2>
    <svg width="800" height="100" aria-label="Calendar heatmap">
      {#each daily as entry}
        <title>{entry.date}: {entry.count}</title>
      {/each}
    </svg>
    <p class="meta">last 84 days</p>
  </section>
</main>

<style>
main {
  max-width: 640px;
  margin: 0 auto;
  padding: 1rem;
  font-family: system-ui, sans-serif;
}
h2 {
  font-size: 0.85rem;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: #666;
  margin-bottom: 0.5rem;
}
.empty {
  color: #888;
  font-size: 0.8rem;
}
.meta {
  color: #888;
  font-size: 0.8rem;
}
.stats-page section {
  margin-top: 1.5rem;
}
svg {
  background: #fff;
  border: 1px solid #ddd;
}
</style>
