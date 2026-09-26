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
    <svg width="600" height="200" aria-label="Weekly activity chart" viewBox="0 0 600 200">
      {#each weekly as entry, i}
        {@const barH = Math.min(160, Math.max(4, entry.count * 20))}
        {@const x = 30 + i * 46}
        <rect x={x} y={180 - barH} width="36" height={barH} fill="#4a90e2" rx="3" />
        <text x={x + 18} y={195} text-anchor="middle" font-size="9" fill="#666">{entry.count}</text>
        <title>{entry.weekStart}: {entry.count}</title>
      {/each}
    </svg>
    <p class="meta">last 12 weeks</p>
  </section>

  <section class="monthly">
    <h2>Monthly Activity</h2>
    <svg width="600" height="200" aria-label="Monthly activity chart" viewBox="0 0 600 200">
      {#each monthly as entry, i}
        {@const barH = Math.min(160, Math.max(4, entry.count * 20))}
        {@const x = 30 + i * 46}
        <rect x={x} y={180 - barH} width="36" height={barH} fill="#e53935" rx="3" />
        <text x={x + 18} y={195} text-anchor="middle" font-size="9" fill="#666">{entry.count}</text>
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
    <svg width="800" height="100" aria-label="Calendar heatmap" viewBox="0 0 800 100">
      {#each daily as entry, i}
        {@const col = i % 14}
        {@const row = Math.floor(i / 14)}
        {@const cx = 10 + col * 55}
        {@const cy = 10 + row * 18}
        <rect x={cx} y={cy} width="40" height="14" fill={entry.fill} rx="2" />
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
