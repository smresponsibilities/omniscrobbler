<script lang="ts">
import type { Snippet } from 'svelte';
import { newestFirst } from '../../core/history';
import type { QueueSummary } from '../../core/queue';
import type { ScrobbleEvent, TrackerSession } from '../../types';
import {
  formatDuration,
  formatPercent,
  formatRelativeTime,
  mediaLabel,
  statusLabel,
} from '../../ui/format';

/**
 * Everything the popup shows, with every value handed in by the container. No storage reads and
 * no extension APIs, so each state can be rendered from props alone and asserted on in
 * `PopupView.test.ts`. `children` is where the container slots in the confirmation prompt.
 */
const RECENT_LIMIT = 8;

interface Props {
  session: TrackerSession | null;
  history: ScrobbleEvent[];
  queue: QueueSummary;
  pendingEvents?: ScrobbleEvent[];
  pattern: string | null;
  tracked: boolean;
  toggleNote: string | null;
  syncing: boolean;
  syncNote: string | null;
  onToggle: (next: boolean) => void;
  onSync: () => void;
  onCancel?: (id: string) => void;
  onOpenOptions: () => void;
  children?: Snippet;
}

let {
  session,
  history,
  queue,
  pendingEvents = [],
  pattern,
  tracked,
  toggleNote,
  syncing,
  syncNote,
  onToggle,
  onSync,
  onCancel,
  onOpenOptions,
  children,
}: Props = $props();

const recent = $derived(newestFirst(history, RECENT_LIMIT));
</script>

<main class="stack">
  <header class="split">
    <h1>Content Scrobbler</h1>
    <button class="ghost" title="Open settings" aria-label="Open settings" onclick={onOpenOptions}>
      ⚙
    </button>
  </header>

  <section class="card">
    {#if pattern}
      <label class="toggle split">
        <span>
          Track this site
          <span class="muted pattern" title={pattern}>{pattern}</span>
        </span>
        <input
          type="checkbox"
          checked={tracked}
          aria-label="Track this site"
          onchange={(event) => onToggle(event.currentTarget.checked)}
        />
      </label>
      {#if toggleNote}
        <p class="alert" role="alert">{toggleNote}</p>
      {/if}
    {:else}
      <p class="muted">This page cannot be tracked. Open a normal website tab.</p>
    {/if}
  </section>

  <section class="card" aria-live="polite">
    <div class="split">
      <h2>Now playing</h2>
      {#if session?.scrobbled}
        <span class="badge ok">Scrobbled</span>
      {:else if session}
        <span class="badge warn">Watching</span>
      {/if}
    </div>

    {#if session}
      <p class="title">{session.rawTitle}</p>
      {#if mediaLabel(session)}
        <p class="muted">{mediaLabel(session)}</p>
      {/if}
      <div class="split progress-row">
        <div
          class="progress"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(session.bestProgress * 100)}
        >
          <span style="width: {formatPercent(session.bestProgress)}"></span>
        </div>
        <span class="muted">{formatPercent(session.bestProgress)}</span>
      </div>
      <p class="muted">last activity {formatRelativeTime(session.lastSeenAt)}</p>
    {:else}
      <p class="empty">Nothing playing. Play a video or open a chapter and it shows up here.</p>
    {/if}
  </section>

  {#if pendingEvents.length > 0}
    <section class="card" aria-label="About to scrobble">
      <div class="split">
        <h2>About to scrobble</h2>
        <span class="badge warn">Undo</span>
      </div>
      {#each pendingEvents as pending (pending.id)}
        <div class="split pending-row">
          <div>
            <p class="title">{pending.state.rawTitle}</p>
            {#if mediaLabel(pending.state)}
              <p class="muted">{mediaLabel(pending.state)}</p>
            {/if}
          </div>
          <button
            class="ghost cancel-scrobble-btn"
            aria-label="Cancel scrobble for {pending.state.rawTitle}"
            onclick={() => onCancel?.(pending.id)}
          >
            Cancel
          </button>
        </div>
      {/each}
    </section>
  {/if}

  <section class="card">
    <div class="split">
      <h2>Delivery</h2>
      <button class="ghost" disabled={syncing} onclick={onSync}>
        {syncing ? 'Syncing…' : 'Sync now'}
      </button>
    </div>
    {#if queue.failed > 0}
      <p class="alert danger" role="alert">
        {queue.failed} event{queue.failed === 1 ? '' : 's'} gave up after 6 attempts. Check the accounts
        page.
      </p>
    {:else if queue.pending > 0}
      <p class="muted">
        {queue.pending} waiting to send{#if queue.nextAttemptAt}
          · next try {formatRelativeTime(queue.nextAttemptAt).replace(' ago', '')}{/if}.
      </p>
    {:else}
      <p class="muted">Everything is delivered. History stays local until you connect a service.</p>
    {/if}
    {#if syncNote}
      <p class="muted" role="status">{syncNote}</p>
    {/if}
  </section>

  {#if children}
    {@render children()}
  {/if}

  <section class="card">
    <div class="split">
      <h2>Recent</h2>
      <span class="muted">{history.length} total</span>
    </div>
    {#if recent.length === 0}
      <p class="empty">No scrobbles yet.</p>
    {:else}
      <ul>
        {#each recent as event (event.id)}
          <li>
            <span class="recent-main">
              <span class="recent-title" title={event.state.rawTitle}>{event.state.rawTitle}</span>
              <span class="muted">
                {mediaLabel(event.state) ?? event.state.connectorId} ·
                {formatRelativeTime(event.createdAt)}
                {#if event.state.duration}
                  · {formatDuration(event.state.duration)}
                {/if}
              </span>
            </span>
            <span
              class="badge"
              class:ok={event.status === 'sent'}
              class:warn={event.status === 'queued'}
              class:danger={event.status === 'failed' || event.status === 'needs-confirmation'}
            >
              {statusLabel(event.status)}
            </span>
          </li>
        {/each}
      </ul>
    {/if}
  </section>
</main>

<style>
main {
  width: 340px;
  padding: 0.75rem;
}

header {
  padding: 0 0.15rem;
}

.toggle {
  gap: 0.5rem;
  font-weight: 600;
  cursor: pointer;
}

.toggle span {
  display: flex;
  flex-direction: column;
}

.toggle input {
  width: 1.05rem;
  height: 1.05rem;
  accent-color: var(--accent);
  cursor: inherit;
}

.pattern {
  font-weight: 400;
  max-width: 14rem;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.title {
  margin: 0.35rem 0 0;
  font-weight: 650;
  overflow-wrap: anywhere;
}

.progress-row {
  margin-top: 0.4rem;
  gap: 0.5rem;
}

.progress {
  flex: 1;
}

section p {
  margin: 0.35rem 0 0;
}

ul {
  list-style: none;
  margin: 0.5rem 0 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
}

li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
}

.recent-main {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.recent-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
