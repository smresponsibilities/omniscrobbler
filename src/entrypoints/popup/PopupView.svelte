<script lang="ts">
import type { Snippet } from 'svelte';
import { newestFirst } from '../../core/history';
import { startTitleReviewSnapshot } from '../../core/start-title-review';
import { sourceMediaKey } from '../../core/media-identity';
import { hasUncertainDelivery, isCancelledEvent, type QueueSummary } from '../../core/queue';
import { coverPalette, thumbGradient } from '../../ui/cover-tint';
import { connectorLabel } from '../../ui/connector-groups';
import {
  coverStamp,
  displayKind,
  eventDisplayTitle,
  formatRelativeTime,
  mediaLabel,
  localRecordStatus,
} from '../../ui/format';
import type { ScrobbleEvent, TrackerSession } from '../../types';
import type { PopupReadState } from '../../ui/popup-read-state';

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
  cancelBasis?: Readonly<Record<string, string>>;
  pattern: string | null;
  tracked: boolean;
  trackedSiteCount: number;
  siteStatus: PopupReadState;
  historyStatus: PopupReadState;
  /** Connected backend labels, e.g. ["AniList", "Webhook"]; empty means local-only mode. */
  destinations?: string[];
  toggleNote: string | null;
  actionBusy?: boolean;
  syncing: boolean;
  syncNote: string | null;
  onToggle: (next: boolean) => void;
  onRetry: () => void;
  onSync: () => void;
  onCancel?: (id: string, basis: string) => void;
  onReviewTitle?: (id: string, title: string, basis: string) => Promise<boolean>;
  onBlockTitle?: (title: string) => void;
  onReread?: (id: string) => void;
  /** Step the active session's episode or chapter by delta (-1 or +1). */
  onStep?: (delta: number) => void;
  /** Optional tab:"sites" | "accounts" routes the options page directly. */
  onOpenOptions: (tab?: string) => void;
  children?: Snippet;
}

let {
  session,
  history,
  queue,
  pendingEvents = [],
  cancelBasis = {},
  pattern,
  tracked,
  trackedSiteCount,
  siteStatus,
  historyStatus,
  destinations = [],
  toggleNote,
  actionBusy = false,
  syncing,
  syncNote,
  onToggle,
  onRetry,
  onSync,
  onCancel,
  onReviewTitle,
  onBlockTitle,
  onReread,
  onStep,
  onOpenOptions,
  children,
}: Props = $props();

const recent = $derived(newestFirst(history, RECENT_LIMIT));
let confirmBlock = $state<string | null>(null);
let reviewId = $state<string | null>(null);
let reviewTitle = $state('');
let reviewBasis = $state<string>();
let reviewConflict = $state(false);
let reviewAttempt = 0;
const activeRecord = $derived(history.find((row) => row.id === session?.occurrenceId));

const showDelivery = $derived(queue.failed > 0 || queue.pending > 0 || Boolean(syncNote));

const firstRun = $derived(
  siteStatus === 'ready' &&
    historyStatus === 'ready' &&
    trackedSiteCount === 0 &&
    !tracked &&
    history.length === 0 &&
    !session &&
    !pendingEvents.length &&
    !showDelivery,
);
const trackable = $derived(siteStatus === 'ready' && pattern !== null);
const readFailed = $derived(siteStatus === 'error' || historyStatus === 'error');
const readPending = $derived(siteStatus === 'loading' || historyStatus === 'loading');

const palette = $derived(
  coverPalette(session?.kind ?? 'show', session?.rawTitle ?? 'OmniScrobbler'),
);

const stepLabel = $derived.by(() => {
  if (!session) return null;
  if (session.episode !== undefined) {
    return session.season === undefined
      ? `Ep ${session.episode}`
      : `S${session.season} E${session.episode}`;
  }
  if (session.chapter !== undefined) return `Ch ${session.chapter}`;
  return null;
});

const stepAvailable = $derived(Boolean(onStep) && stepLabel !== null);

const sessionKindLabel = $derived(session ? displayKind(session) : '');

const stampText = $derived(session ? coverStamp(session) : '');

const progressPercent = $derived(
  session ? Math.round(Math.min(1, Math.max(0, session.bestProgress)) * 100) : 0,
);

const showHairline = $derived(Boolean(session) && session!.bestProgress > 0);

const destinationText = $derived(destinations.join(' · ') || 'Local only');

function formatRetryDelay(at: number): string {
  const seconds = Math.max(0, Math.ceil((at - Date.now()) / 1000));
  return seconds === 0
    ? 'now'
    : seconds < 60
      ? 'in ' + seconds + 's'
      : 'in ' + Math.ceil(seconds / 60) + ' min';
}

function stampFor(event: ScrobbleEvent): { text: string; cls: string } {
  if (hasUncertainDelivery(event)) return { text: 'UNCERTAIN', cls: 'warn' };
  if (event.status === 'sent') return { text: 'SENT', cls: 'ok' };
  if (event.status === 'failed') {
    return isCancelledEvent(event)
      ? { text: 'VOID', cls: 'void' }
      : { text: 'FAIL', cls: 'danger' };
  }
  if (event.status === 'queued') return { text: 'QUEUED', cls: 'warn' };
  if (event.status === 'needs-confirmation') return { text: 'NEEDS REVIEW', cls: 'warn' };
  return { text: localRecordStatus(event).toUpperCase(), cls: 'void' };
}

function rowMeta(event: ScrobbleEvent): string {
  const position = mediaLabel(event.state);
  const site = connectorLabel(event.state.connectorId, event.state.url);
  return `${position ? position + ' · ' : ''}${site} · ${formatRelativeTime(event.createdAt)}`;
}
</script>

<main class="hy-popup">
  <header class="hy-top">
    <nav class="hy-pills" aria-label="Popup sections">
      <span class="hy-pill active" aria-current="page">Playing</span>
      <button class="hy-pill" type="button" onclick={() => onOpenOptions('sites')}>Sites</button>
      <button class="hy-pill" type="button" onclick={() => onOpenOptions('accounts')}>
        Accounts
      </button>
    </nav>
    <button
      class="hy-settings"
      type="button"
      aria-label="Open settings"
      title="Open settings"
      onclick={() => onOpenOptions()}
    >
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <path
          d="M8 6a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm6 2a6 6 0 0 0-.1-1l1.7-1.3-1.6-2.8-2 .8a6 6 0 0 0-1.7-1L10 0H6l-.3 2.7a6 6 0 0 0-1.7 1l-2-.8-1.6 2.8L1.1 7A6 6 0 0 0 1 8c0 .34.03.67.1 1l-1.7 1.3 1.6 2.8 2-.8a6 6 0 0 0 1.7 1L6 16h4l.3-2.7a6 6 0 0 0 1.7-1l2 .8 1.6-2.8-1.7-1.3c.07-.33.1-.66.1-1z"
          fill="currentColor"
        />
      </svg>
    </button>
  </header>

  {#if firstRun}
    <section class="card hy-first">
      <h2>Start tracking</h2>
      <p class="muted">
        Enable one site, then play a video or open a chapter there. Your activity appears in
        History. No account is needed to keep a local history.
      </p>
      <button class="primary" type="button" onclick={() => onOpenOptions('sites')}>
        Choose sites to track
      </button>
      {#if trackable}
        <button
          type="button"
          class="ghost"
          disabled={actionBusy || syncing}
          onclick={() => onToggle(true)}>Track site</button
        >
      {/if}
      {#if toggleNote}
        <p class="alert" role="alert">{toggleNote}</p>
      {/if}
    </section>
  {:else}
    <section
      class="hy-hero-wrap"
      style="--hy-spot: {palette.spot}; --hy-glow-a: {palette.glowA}; --hy-glow-b: {palette.glowB}; --hy-card-top: {palette.cardTop}; --hy-card-bot: {palette.cardBot};"
    >
      <div class="hy-hero">
        <div class="hy-hero-main">
          {#if session}
            <div class="hy-cover" style="background: {palette.posterGradient};">
              <span class="hy-cover-stamp serif">{stampText}</span>
              <span class="sr-only">Cover for {session.rawTitle}</span>
            </div>
            <div class="hy-info">
              <p class="hy-eyebrow">
                {sessionKindLabel.toUpperCase()} · {connectorLabel(
                  session.connectorId,
                  session.url,
                ).toUpperCase()}
              </p>
              <h2 class="hy-title">{session.rawTitle}</h2>
              {#if activeRecord?.reviewTitle}
                <p class="muted">Review as: {activeRecord.reviewTitle}</p>
              {/if}
              <p class="muted">
                {session.cancelled
                  ? 'Cancelled'
                  : session.scrobbled
                    ? 'Recorded'
                    : Date.now() - session.lastSeenAt > 60_000
                      ? 'Last detected'
                      : session.lastPaused
                        ? 'Paused'
                        : 'Tracking'}
              </p>
              {#if stepAvailable}
                <span class="hy-stepper tnum">
                  <button
                    class="hy-step"
                    type="button"
                    aria-label="Previous episode or chapter"
                    disabled={actionBusy || syncing}
                    onclick={() => onStep?.(-1)}
                  >
                    -
                  </button>
                  <span class="hy-step-label">{stepLabel}</span>
                  <button
                    class="hy-step"
                    type="button"
                    aria-label="Next episode or chapter"
                    disabled={actionBusy || syncing}
                    onclick={() => onStep?.(1)}
                  >
                    +
                  </button>
                </span>
              {/if}
              {#if showHairline}
                <div
                  class="hy-hairline"
                  role="progressbar"
                  aria-label="Highest observed progress"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={progressPercent}
                >
                  <span style="--hy-w: {progressPercent}"></span>
                </div>
              {/if}
            </div>
          {:else if readPending && !readFailed}
            <p class="hy-empty" role="status">Checking this tab and local activity…</p>
          {:else if readFailed}
            <p class="hy-empty">The current activity could not be verified.</p>
          {:else if !trackable}
            <p class="hy-empty">Open a trackable website tab to see what is playing.</p>
          {:else if !tracked}
            <p class="hy-empty">Tracking is off for this site.</p>
          {:else}
            <p class="hy-empty">
              Nothing playing. Press play or open a chapter and it shows up here.
            </p>
          {/if}
        </div>
        {#if trackable}
          <div class="hy-subbar">
            <span class="hy-dests">{destinationText}</span>
            <button
              class="hy-track"
              type="button"
              aria-pressed={tracked}
              disabled={actionBusy || syncing}
              onclick={() => onToggle(!tracked)}
            >
              {tracked ? 'Pause site' : 'Track site'}
            </button>
          </div>
        {/if}
      </div>
    </section>

    {#if session && onBlockTitle}
      <div class="card">
        {#if onReread && session.kind === 'manga' && session.scrobbled && !session.cancelled && session.occurrenceId && sourceMediaKey(session)}
          <button
            class="ghost"
            disabled={session.rereadRequestedAt !== undefined}
            onclick={() => session?.occurrenceId && onReread?.(session.occurrenceId)}
          >
            {session.rereadRequestedAt !== undefined ? 'Reread requested' : 'Record local reread'}
          </button>
        {/if}
        {#if onCancel && session.occurrenceId && cancelBasis[session.occurrenceId] && !session.scrobbled && !session.cancelled}
          <button
            class="ghost"
            disabled={actionBusy || syncing}
            onclick={() => {
              const id = session?.occurrenceId;
              if (id && typeof cancelBasis[id] === 'string') onCancel?.(id, cancelBasis[id]);
            }}>Cancel this capture</button
          >
        {/if}
        {#if onReviewTitle && activeRecord?.startedOnly && activeRecord.status === 'pending' && session.occurrenceId && !session.scrobbled && !session.cancelled}
          {#if reviewId === session.occurrenceId}
            <form
              onsubmit={async (e) => {
                e.preventDefault();
                if (!reviewId || !reviewBasis || !onReviewTitle || reviewConflict || actionBusy)
                  return;
                const attempted = ++reviewAttempt;
                const saved = await onReviewTitle(reviewId, reviewTitle, reviewBasis);
                if (attempted !== reviewAttempt) return;
                if (saved) reviewId = null;
                else reviewConflict = true;
              }}
            >
              <input aria-label="Title to review" maxlength="500" bind:value={reviewTitle} />
              {#if reviewConflict}
                <button
                  type="button"
                  class="ghost"
                  disabled={actionBusy || syncing}
                  onclick={() => {
                    if (!activeRecord?.startedOnly) return;
                    reviewBasis = startTitleReviewSnapshot(activeRecord);
                    reviewConflict = false;
                  }}>Review current title</button
                >
              {/if}
              <button disabled={actionBusy || syncing || reviewConflict || !reviewTitle.trim()}
                >Save for review</button
              >
              <button
                type="button"
                class="ghost"
                onclick={() => {
                  reviewAttempt++;
                  reviewId = null;
                }}>Cancel</button
              >
            </form>
          {:else}
            <button
              class="ghost"
              disabled={actionBusy || syncing}
              onclick={() => {
                if (!activeRecord?.startedOnly) return;
                reviewAttempt++;
                reviewId = activeRecord.id;
                reviewBasis = startTitleReviewSnapshot(activeRecord);
                reviewTitle = activeRecord.reviewTitle ?? activeRecord.state.rawTitle;
                reviewConflict = false;
              }}>Correct title…</button
            >
          {/if}
        {/if}
        {#if confirmBlock === session.rawTitle}
          <p class="muted">Block future titles containing “{session.rawTitle}” on every site?</p>
          <button
            class="ghost"
            disabled={actionBusy || syncing}
            onclick={() => {
              if (session) onBlockTitle?.(session.rawTitle);
              confirmBlock = null;
            }}>Block future matches</button
          >
          <button class="ghost" onclick={() => (confirmBlock = null)}>Cancel</button>
        {:else}
          <button
            class="ghost"
            disabled={actionBusy || syncing}
            onclick={() => (confirmBlock = session?.rawTitle ?? null)}
          >
            Block title…
          </button>
        {/if}
        <button class="ghost" onclick={() => onOpenOptions('history')}>Edit history</button>
      </div>
    {/if}

    {#if readFailed}
      <section class="card" aria-label="Retry reading activity">
        <p class="muted" role="alert">
          {siteStatus === 'error'
            ? 'Could not verify site access.'
            : 'Could not read local history.'}
        </p>
        <button class="ghost" type="button" onclick={onRetry}>Try again</button>
      </section>
    {/if}

    {#if toggleNote}
      <p class="alert" role="alert">{toggleNote}</p>
    {/if}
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
              type="button"
              aria-label="Cancel scrobble for {pending.state.rawTitle}"
              disabled={actionBusy || syncing || !cancelBasis[pending.id]}
              onclick={() => {
                const basis = cancelBasis[pending.id];
                if (typeof basis === 'string') onCancel?.(pending.id, basis);
              }}
            >
              Cancel
            </button>
          </div>
        {/each}
      </section>
    {/if}

    {#if showDelivery}
      <section class="card">
        <div class="split">
          <h2>Delivery</h2>
          <button class="ghost" type="button" disabled={syncing || actionBusy} onclick={onSync}>
            {syncing ? 'Syncing…' : 'Sync now'}
          </button>
        </div>
        {#if (queue.uncertain ?? 0) > 0}
          <p class="muted">
            {queue.uncertain} event(s) have an uncertain delivery outcome. Check History before retrying.
          </p>
        {/if}
        {#if queue.failed > 0}
          <p class="alert danger" role="alert">
            {queue.failed} event{queue.failed === 1 ? '' : 's'} need attention. Check the accounts page.
          </p>
        {:else if queue.pending > 0}
          <p class="muted">
            {queue.pending} waiting to send{#if queue.nextAttemptAt}
              · next try {formatRetryDelay(queue.nextAttemptAt)}{/if}.
          </p>
        {/if}
        {#if syncNote}
          <p class="muted" role="status">{syncNote}</p>
        {/if}
      </section>
    {/if}

    <section class="card hy-recent">
      <div class="split">
        <h2>Recent</h2>
        <button class="ghost" onclick={() => onOpenOptions('history')}>View history</button>
      </div>
      {#if recent.length === 0}
        <p class="empty">
          {historyStatus === 'loading'
            ? 'Reading local history…'
            : historyStatus === 'error'
              ? 'Local history is unavailable.'
              : 'No scrobbles yet.'}
        </p>
      {:else}
        <ul>
          {#each recent as event (event.id)}
            <li>
              <span
                class="hy-thumb"
                data-thumb
                style="background: {thumbGradient(event.state.kind, event.state.rawTitle)};"
                aria-hidden="true"
              ></span>
              <span class="hy-recent-main">
                <span class="hy-recent-title">{eventDisplayTitle(event)}</span>
                <span class="muted">{rowMeta(event)}</span>
              </span>
              <span class="hy-stamp mono {stampFor(event).cls}">{stampFor(event).text}</span>
            </li>
          {/each}
        </ul>
      {/if}
    </section>
  {/if}

  {#if children}
    {@render children()}
  {/if}
</main>

<style>
.hy-popup {
  width: min(376px, 100vw);
  box-sizing: border-box;
  overflow-wrap: anywhere;
  padding: 0.75rem;
  display: flex;
  flex-direction: column;
  gap: 0.65rem;
}

.hy-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  padding: 0 0.1rem;
}

.hy-pills {
  display: flex;
  gap: 0.35rem;
}

.hy-pill {
  border: 1px solid var(--border);
  background: transparent;
  color: var(--muted);
  font-size: 0.75rem;
  font-weight: 600;
  padding: 0.28rem 0.72rem;
  border-radius: 999px;
  cursor: pointer;
}

.hy-pill:hover {
  color: var(--text);
  background: var(--surface-2);
}

.hy-pill.active {
  background: var(--pill-bg);
  color: var(--pill-ink);
  border-color: var(--pill-bg);
  box-shadow: var(--specular);
}

.hy-settings {
  width: 28px;
  height: 28px;
  padding: 5px;
  border-radius: 999px;
  border-color: transparent;
  background: transparent;
  color: var(--muted);
  cursor: pointer;
}

.hy-settings:hover {
  background: var(--surface-2);
  color: var(--text);
}

.hy-settings svg {
  width: 15px;
  height: 15px;
  display: block;
}

.hy-first {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 0.6rem;
}

.hy-first p {
  margin: 0;
}

.hy-hero-wrap {
  position: relative;
}

.hy-hero-wrap::before {
  content: '';
  position: absolute;
  inset: 6px 10px -8px;
  border-radius: 18px;
  background: radial-gradient(
    circle at 16% 44%,
    var(--hy-glow-a),
    var(--hy-glow-b) 62%,
    transparent 100%
  );
  filter: blur(16px);
  z-index: 0;
  pointer-events: none;
}

.hy-hero {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  padding: 15px;
  border-radius: 16px;
  border: 1px solid var(--border);
  background:
    radial-gradient(240px 140px at 14% 42%, var(--hy-spot), transparent 72%),
    linear-gradient(155deg, var(--hy-card-top) 0%, var(--hy-card-bot) 100%);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.15),
    0 18px 40px -16px rgba(0, 0, 0, 0.6);
}

.hy-hero-main {
  display: flex;
  gap: 14px;
  align-items: center;
}

.hy-cover {
  position: relative;
  flex: none;
  width: 50px;
  height: 70px;
  border-radius: 7px;
  border: 1px solid rgba(255, 255, 255, 0.2);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.24),
    0 8px 18px rgba(0, 0, 0, 0.48);
}

.hy-cover-stamp {
  position: absolute;
  left: 6px;
  bottom: 5px;
  font-size: 0.92rem;
  line-height: 0.95;
  color: rgba(255, 255, 255, 0.95);
  text-shadow: 0 1px 3px rgba(0, 0, 0, 0.78);
}

.hy-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.hy-eyebrow {
  margin: 0;
  font-family: var(--mono);
  font-size: 0.62rem;
  letter-spacing: 0.09em;
  color: rgba(246, 234, 237, 0.66);
}

.hy-title {
  margin: 0;
  font-size: 1.02rem;
  font-weight: 650;
  line-height: 1.25;
  color: #f6eaed;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  overflow-wrap: anywhere;
  line-clamp: 2;
}

.hy-stepper {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  align-self: flex-start;
  background: rgba(12, 8, 10, 0.42);
  border-radius: 999px;
  padding: 1px;
  box-shadow: inset 0 1px 2px rgba(0, 0, 0, 0.4);
}

.hy-step {
  width: 22px;
  height: 22px;
  padding: 0;
  border: none;
  background: transparent;
  color: rgba(246, 234, 237, 0.85);
  font-size: 0.85rem;
  line-height: 1;
  border-radius: 999px;
  cursor: pointer;
}

.hy-step:hover {
  background: rgba(255, 255, 255, 0.1);
}

.hy-step-label {
  font-family: var(--mono);
  font-size: 0.68rem;
  padding: 0 6px;
  color: rgba(246, 234, 237, 0.9);
}

.hy-hairline {
  margin-top: 2px;
  height: 2px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.18);
  overflow: hidden;
}

.hy-hairline > span {
  display: block;
  height: 100%;
  background: rgba(255, 255, 255, 0.85);
  width: calc(var(--hy-w) * 1%);
  transition: width 300ms ease;
}

.hy-empty {
  margin: 0;
  color: rgba(246, 234, 237, 0.85);
  font-size: 0.85rem;
}

.hy-subbar {
  margin-top: 0.72rem;
  padding-top: 0.6rem;
  border-top: 1px solid rgba(255, 255, 255, 0.1);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
}

.hy-dests {
  font-size: 0.74rem;
  color: rgba(246, 234, 237, 0.75);
}

.hy-track {
  border-radius: 999px;
  border: 1px solid rgba(255, 204, 216, 0.22);
  background: rgba(255, 255, 255, 0.08);
  color: #f6eaed;
  padding: 0.22rem 0.7rem;
  font-size: 0.72rem;
  font-weight: 600;
}

.hy-track:hover {
  background: rgba(255, 255, 255, 0.15);
}

.hy-track[aria-pressed='false'] {
  background: var(--pill-bg);
  color: var(--pill-ink);
  border-color: var(--pill-bg);
}

.pending-row {
  padding-top: 0.5rem;
}

.title {
  margin: 0;
  font-weight: 650;
  overflow-wrap: anywhere;
}

section p {
  margin: 0.35rem 0 0;
}

ul {
  list-style: none;
  margin: 0.6rem 0 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 0.55rem;
}

li {
  display: flex;
  align-items: center;
  gap: 0.55rem;
}

.hy-thumb {
  flex: none;
  width: 36px;
  height: 36px;
  border-radius: 8px;
  border: 1px solid var(--border);
  box-shadow: var(--specular);
}

.hy-recent-main {
  display: flex;
  flex-direction: column;
  min-width: 0;
  flex: 1;
}

.hy-recent-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.hy-stamp {
  font-size: 0.62rem;
  letter-spacing: 0.08em;
  white-space: nowrap;
}

.hy-stamp.ok {
  color: var(--ok);
}

.hy-stamp.warn {
  color: var(--warn);
}

.hy-stamp.danger {
  color: var(--danger);
}

.hy-stamp.void {
  color: var(--muted);
}
</style>
