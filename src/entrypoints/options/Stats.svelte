<script lang="ts">
import { onMount } from 'svelte';
import { get, onLocalChange } from '../../core/storage';
import { applicationLedgerDatabase, usesLedger } from '../../core/ledger/runtime';
import { analyzeHistory } from '../../core/export/streaming';
import type { StreamingAnalytics } from '../../core/export/streaming-contract';
import type { ScrobbleEvent } from '../../types';
import {
  barHeights,
  comparePeriods,
  colorForCount,
  dailyCounts,
  monthlyCounts,
  topTitles,
  weeklyCounts,
} from './stats';

const WEEK_BARS = 12;
const MONTH_BARS = 12;
const HEATMAP_DAYS = 84;

let events = $state<ScrobbleEvent[]>([]);
let total = $state(0);
let readState = $state<'loading' | 'ready' | 'error'>('loading');
let hasSnapshot = $state(false);
let heading = $state<HTMLHeadingElement>();
let revision = 0;
let disposed = false;
let analysis = $state<StreamingAnalytics>();
let controller: AbortController | undefined;

const weekly = $derived(
  analysis
    ? analysis.weekly.map(({ key, count }) => ({ weekStart: key, count }))
    : weeklyCounts(events, WEEK_BARS),
);
const monthly = $derived(
  analysis
    ? analysis.monthly.map(({ key, count }) => ({ month: key, count }))
    : monthlyCounts(events, MONTH_BARS),
);
const top = $derived(analysis?.topTitles ?? topTitles(events, 8));
const daily = $derived(
  analysis
    ? analysis.daily.map(({ key, count }) => ({ date: key, count, fill: colorForCount(count) }))
    : dailyCounts(events, HEATMAP_DAYS),
);

// Bars scale to the busiest bucket, so a quiet month still shows its shape.
const weeklyBars = $derived(
  barHeights(
    weekly.map((entry) => entry.count),
    120,
    3,
  ),
);
const monthlyBars = $derived(
  barHeights(
    monthly.map((entry) => entry.count),
    120,
    3,
  ),
);

const thisWeek = $derived(weekly.at(-1)?.count ?? 0);
const weekComparison = $derived(
  weekly.length >= 2
    ? comparePeriods(weekly[weekly.length - 1]?.count ?? 0, weekly[weekly.length - 2]?.count ?? 0)
    : comparePeriods(weekly[0]?.count ?? 0, 0),
);

const thisMonth = $derived(monthly.at(-1)?.count ?? 0);
const monthComparison = $derived(
  monthly.length >= 2
    ? comparePeriods(
        monthly[monthly.length - 1]?.count ?? 0,
        monthly[monthly.length - 2]?.count ?? 0,
      )
    : comparePeriods(monthly[0]?.count ?? 0, 0),
);

const busiestDay = $derived(
  daily.reduce((best, entry) => (entry.count > best ? entry.count : best), 0),
);

async function refresh() {
  const current = ++revision;
  controller?.abort();
  const next = new AbortController();
  controller = next;
  readState = 'loading';
  try {
    if (usesLedger()) {
      const result = await analyzeHistory(await applicationLedgerDatabase(), {
        asOf: Date.now(),
        days: HEATMAP_DAYS,
        weeks: WEEK_BARS,
        months: MONTH_BARS,
        topLimit: 8,
        signal: next.signal,
      });
      if (disposed || current !== revision) return;
      analysis = result;
      total = result.totalOccurrences;
    } else {
      const rows = (await get('history')) ?? [];
      if (disposed || current !== revision) return;
      events = rows;
      total = rows.length;
    }
    hasSnapshot = true;
    readState = 'ready';
  } catch {
    if (!disposed && current === revision) readState = 'error';
  } finally {
    if (current === revision) controller = undefined;
  }
}

function retry() {
  heading?.focus();
  void refresh();
}

onMount(() => {
  void refresh();
  const unsubscribe = onLocalChange(
    () => void refresh(),
    (key) => key === 'history',
  );
  return () => {
    disposed = true;
    controller?.abort();
    revision++;
    unsubscribe();
  };
});
</script>

<section class="card">
  <h2 tabindex="-1" bind:this={heading}>Activity</h2>
  <p class="muted">
    Activity charts count completed local captures, not unfinished starts or cancelled records.
    Delivery outcomes are separate.
  </p>
  {#if readState === 'error'}
    <p class="alert danger" role="alert">Unable to refresh statistics. History was not changed.</p>
    <button class="ghost" onclick={retry}>Retry statistics</button>
  {:else if readState === 'loading' && !hasSnapshot}
    <p class="muted" role="status">Reading local activity…</p>
  {:else}
    {#if readState === 'loading'}
      <p class="muted" role="status">Updating statistics. Showing the last completed result.</p>
    {/if}
    {#if analysis?.skippedMalformed}
      <p class="alert" role="status">
        Skipped malformed records: {analysis.skippedMalformed}. History remains unchanged.
      </p>
    {/if}
    <div class="tiles">
      <div class="tile">
        <span class="value">{total}</span>
        <span class="muted">total history records</span>
      </div>
      <div class="tile">
        <span class="value">{thisWeek}</span>
        <span class="muted">
          completed this week
          {#if weekComparison.delta !== 0}
            <span class="delta {weekComparison.delta > 0 ? 'up' : 'down'}">
              ({weekComparison.delta > 0 ? '+' : ''}{weekComparison.delta}%)
            </span>
          {/if}
        </span>
      </div>
      <div class="tile">
        <span class="value">{top[0]?.count ?? 0}</span>
        <span class="muted">{top[0]?.title ?? 'no top title yet'}</span>
      </div>
      <div class="tile">
        <span class="value">{busiestDay}</span>
        <span class="muted">busiest day (last 12 weeks)</span>
      </div>
    </div>

    {#if analysis}
      <p class="muted">
        Completed activity records: {analysis.activeOccurrences} · Current streak: {analysis.currentStreak}
        days · Longest streak: {analysis.longestStreak} days
      </p>
      <h3>Media kinds</h3>
      <ul>
        {#each Object.entries(analysis.byKind) as [kind, count] (kind)}
          <li><span>{kind}</span><span>{count}</span></li>
        {/each}
      </ul>
      {#if Object.keys(analysis.byDestination).length}
        <h3>Delivery outcomes</h3>
        <ul>
          {#each Object.entries(analysis.byDestination) as [destination, counts] (destination)}
            <li>
              <span>{destination}</span>
              <span class="muted">
                {counts.delivered} delivered · {counts.uncertain} uncertain · {counts.failed} failed ·
                {counts.pending} pending
              </span>
            </li>
          {/each}
        </ul>
      {/if}
    {/if}

    {#if total === 0 && readState === 'ready'}
      <p class="empty">Nothing scrobbled yet; this fills in as you watch and read.</p>
    {:else if total > 0}
      <h3>Last {WEEK_BARS} weeks</h3>
      <svg viewBox="0 0 600 150" role="img" aria-label="Scrobbles per week">
        {#each weekly as entry, i (entry.weekStart)}
          <rect
            class="bar"
            x={10 + i * 48}
            y={130 - (weeklyBars[i] ?? 0)}
            width="34"
            height={weeklyBars[i] ?? 0}
            rx="3"
          />
          <text class="value-label" x={27 + i * 48} y={145} text-anchor="middle">
            {entry.count}
          </text>
          <title>{entry.weekStart}: {entry.count}</title>
        {/each}
      </svg>

      <h3>Last {MONTH_BARS} months</h3>
      <svg viewBox="0 0 600 150" role="img" aria-label="Scrobbles per month">
        {#each monthly as entry, i (entry.month)}
          <rect
            class="bar alt"
            x={10 + i * 48}
            y={130 - (monthlyBars[i] ?? 0)}
            width="34"
            height={monthlyBars[i] ?? 0}
            rx="3"
          />
          <text class="value-label" x={27 + i * 48} y={145} text-anchor="middle">
            {entry.count}
          </text>
          <title>{entry.month}: {entry.count}</title>
        {/each}
      </svg>

      <h3>Top titles</h3>
      <ul>
        {#each top as entry (entry.title)}
          <li>
            <span class="title">{entry.title}</span>
            <span class="muted">{entry.count} scrobbles</span>
          </li>
        {/each}
      </ul>

      <h3>Last {HEATMAP_DAYS} days</h3>
      <div class="heatmap">
        <svg viewBox="0 0 276 161" role="img" aria-label="Daily scrobble heatmap">
          {#each daily as entry, i (entry.date)}
            <rect
              x={Math.floor(i / 7) * 23}
              y={(i % 7) * 23}
              width="20"
              height="20"
              rx="3"
              fill={entry.fill}
            />
            <title>{entry.date}: {entry.count}</title>
          {/each}
        </svg>
      </div>
    {/if}
  {/if}
</section>

<style>
h3 {
  margin: 1.1rem 0 0.4rem;
  font-size: 0.8rem;
}

.tiles {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr));
  gap: 0.6rem;
  margin-top: 0.6rem;
}

.tile {
  display: flex;
  flex-direction: column;
  background: var(--surface-2);
  border-radius: var(--radius-sm);
  padding: 0.5rem 0.65rem;
}

.value {
  font-size: 1.3rem;
  font-weight: 650;
}

svg {
  width: 100%;
  height: auto;
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
}

.bar {
  fill: var(--accent);
}

.bar.alt {
  fill: var(--ok);
}

.value-label {
  font-size: 10px;
  fill: var(--muted);
}

.heatmap svg {
  max-width: 300px;
}

ul {
  list-style: none;
  padding: 0;
  margin: 0;
}

li {
  display: flex;
  justify-content: space-between;
  gap: 0.75rem;
  padding: 0.3rem 0;
  border-top: 1px solid var(--border);
}

.delta {
  font-size: 0.75rem;
  margin-left: 0.25rem;
}

.delta.up {
  color: var(--ok);
}

.delta.down {
  color: var(--danger);
}

.title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
