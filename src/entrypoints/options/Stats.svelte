<script lang="ts" context="module">
import type { ScrobbleEvent } from '../../types';

export type WeekCount = { weekStart: string; count: number };
export type MonthCount = { month: string; count: number };
export type TitleCount = { title: string; count: number };
export type DayCount = { date: string; count: number; fill: string };

export function startOfWeek(date: Date): Date {
  const d = new Date(date);
  const day = d.getDay() || 7;
  d.setDate(d.getDate() - day + 1);
  d.setHours(0, 0, 0, 0);
  return d;
}

export function weekKey(date: Date): string {
  return startOfWeek(date).toISOString().slice(0, 10);
}

export function monthKey(date: Date): string {
  return date.toISOString().slice(0, 7);
}

export function dayKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function colorForCount(count: number): string {
  if (count === 0) return '#f0f0f0';
  if (count === 1) return '#ffeda0';
  if (count === 2) return '#fed766';
  if (count === 3) return '#febc4c';
  if (count <= 5) return '#fd8d3c';
    return '#e53935';
}

export function weeklyCounts(events: ScrobbleEvent[], weeks = 12): WeekCount[] {
  const result = new Map<string, number>();
  for (const event of events) {
    const wk = weekKey(new Date(event.createdAt));
    result.set(wk, (result.get(wk) ?? 0) + 1);
  }
  const sorted = Array.from(result.entries()).sort(
    (a, b) => new Date(b[0]).getTime() - new Date(a[0]).getTime(),
  );
  const out: WeekCount[] = [];
  let w = 0;
  while (w < weeks && sorted.length > 0) {
    const [key, count] = sorted.pop()!;
    const ws = startOfWeek(new Date(key));
    out.push({ weekStart: ws.toISOString().slice(0, 10), count });
    w++;
  }
  while (w < weeks) {
    const ws = startOfWeek(new Date());
    ws.setDate(ws.getDate() - (w + 1) * 7);
    out.push({ weekStart: ws.toISOString().slice(0, 10), count: 0 });
    w++;
  }
  return out.reverse();
}

export function monthlyCounts(events: ScrobbleEvent[], months = 12): MonthCount[] {
  const result = new Map<string, number>();
  for (const event of events) {
    const mk = monthKey(new Date(event.createdAt));
    result.set(mk, (result.get(mk) ?? 0) + 1);
  }
  const sorted = Array.from(result.entries()).sort(
    (a, b) => new Date(b[0]).getTime() - new Date(a[0]).getTime(),
  );
  const out: MonthCount[] = [];
  let m = 0;
  while (m < months && sorted.length > 0) {
    const [key, count] = sorted.pop()!;
    out.push({ month: key, count });
    m++;
  }
  while (m < months) {
    const d = new Date();
    d.setMonth(d.getMonth() - (m + 1));
    out.push({
      month: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`,
      count: 0,
    });
    m++;
  }
  return out.reverse();
}

export function topTitles(events: ScrobbleEvent[], limit = 10): TitleCount[] {
  const result = new Map<string, number>();
  for (const event of events) {
    const title = event.state.rawTitle;
    result.set(title, (result.get(title) ?? 0) + 1);
  }
  const sorted = Array.from(result.entries()).sort((a, b) => b[1] - a[1]);
  const out: TitleCount[] = [];
  for (let i = 0; i < limit && i < sorted.length; i++) {
    out.push({ title: sorted[i][0], count: sorted[i][1] });
  }
  return out;
}

export function dailyCounts(events: ScrobbleEvent[], days = 84): DayCount[] {
  const result = new Map<string, number>();
  for (const event of events) {
    const d = dayKey(new Date(event.createdAt));
    result.set(d, (result.get(d) ?? 0) + 1);
  }
  const sorted = Array.from(result.entries()).sort(
    (a, b) => new Date(a[0]).getTime() - new Date(b[0]).getTime(),
  );
  const out: DayCount[] = [];
  let d = 0;
  while (d < days && sorted.length > 0) {
    const [key, count] = sorted.pop()!;
    const date = new Date(key);
    out.push({ date: date.toISOString().slice(0, 10), count, fill: colorForCount(count) });
    d++;
  }
  while (d < days) {
    const dt = new Date();
    dt.setDate(dt.getDate() - (d + 1));
    out.push({ date: dt.toISOString().slice(0, 10), count: 0, fill: colorForCount(0) });
    d++;
  }
  return out.reverse();
}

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
}</style>
