<script lang="ts">
import { onMount } from 'svelte';
import EpisodeReviewPreview from '../options/EpisodeReviewPreview.svelte';
import { browser } from 'wxt/browser';
import {
  requiresUnitReview,
  UNIT_NUMBER_REQUIRED,
  UNIT_SEASON_REQUIRED,
} from '../../core/unit-rules';
import { applicationLedger } from '../../core/ledger/runtime';
import { backendsFor } from '../../backends';
import { siteCandidates } from '../../core/site-policy';
import {
  confirmChoice,
  discardAsNotMedia,
  listPending,
  localAmbiguousChoices,
  mapPendingUnit,
} from '../../core/confirmation';
import { onLocalChange } from '../../core/storage';
import { hasDataConsent } from '../../core/data-consent';
import { cleanTitle } from '../../core/resolver/clean';
import { effectiveRules } from '../../core/rules-editor';
import { connectorLabel } from '../../ui/connector-groups';
import { kindLabel } from '../../ui/format';
import type { ResolvedMedia, ScrobbleEvent } from '../../types';

let pending = $state<ScrobbleEvent[]>([]);
// Candidates are re-fetched live when the popup opens, not stored with the event.
let candidatesByEvent = $state<Record<string, ResolvedMedia[]>>({});
let searching = $state(false);
let queries = $state<Record<string, string>>({});
let manualSearchId = $state<string | null>(null);
let remember = $state<Record<string, boolean>>({});
let selected = $state<{ id: string; choice: ResolvedMedia; key: number } | null>(null);
let reviewedBasis = $state<string>();
let selectionCounter = 0;
let busy = $state<string | null>(null);
let unitId = $state<string | null>(null);
let season = $state<number | undefined>();
let episode = $state<number | undefined>();
let chapter = $state<number | undefined>();
function editUnit(event: ScrobbleEvent) {
  unitId = event.id;
  selected = null;
  season = event.state.season;
  episode = event.state.episode;
  chapter = event.state.chapter;
}
async function saveUnit(event: ScrobbleEvent) {
  busy = event.id;
  error = null;
  try {
    const correction =
      event.state.kind === 'show'
        ? { season, episode }
        : event.state.kind === 'anime'
          ? { episode }
          : { chapter };
    const valid = Object.fromEntries(
      Object.entries(correction).filter(([, value]) => value !== undefined),
    );
    if (!(await mapPendingUnit(event.id, valid))) {
      error = 'Enter valid units. This capture may no longer be editable.';
      return;
    }
    unitId = null;
    await refresh();
  } catch {
    error = 'Unable to save unit mapping.';
  } finally {
    busy = null;
  }
}
let error = $state<string | null>(null);
let revision = 0;
let disposed = false;

async function searchCandidates(
  event: ScrobbleEvent,
  manualTitle?: string,
): Promise<ResolvedMedia[]> {
  if (event.releaseReview === 'unreviewed' || event.releaseReview === 'kept-local') return [];
  if (requiresUnitReview(event.lastError) && manualTitle === undefined)
    return event.resolved ? [event.resolved] : [];
  if (manualTitle === undefined && event.lastError === 'ambiguous-id') {
    return localAmbiguousChoices(event);
  }
  if (!(await hasDataConsent('tracker'))) return [];
  const title =
    manualTitle ??
    event.reviewTitle ??
    cleanTitle(event.state.rawTitle, await effectiveRules(), event.state.kind);
  for (const backend of await siteCandidates(event, backendsFor(event.state.kind))) {
    if (!(await backend.isConnected().catch(() => false))) continue;
    try {
      const rows = (await backend.search(title, event.state.kind)).filter(
        (choice) => choice.kind === event.state.kind && Object.keys(choice.ids).length > 0,
      );
      if (rows.length) return rows.slice(0, 20);
    } catch {
      continue; // a failing backend falls through to the next supporting one
    }
  }
  return [];
}

async function refresh() {
  const current = ++revision;
  try {
    const rows = await listPending();
    if (disposed || current !== revision) return;
    pending = rows;
    candidatesByEvent = {};
    searching = rows.length > 0;
    const entries: Array<readonly [string, ResolvedMedia[]]> = [];
    for (const event of rows) {
      if (disposed || current !== revision) return;
      entries.push([event.id, await searchCandidates(event)]);
    }
    if (disposed || current !== revision) return;
    candidatesByEvent = Object.fromEntries(entries);
    searching = false;
  } catch {
    if (!disposed && current === revision) {
      searching = false;
      error ??= 'Unable to refresh confirmation.';
    }
  }
}

async function searchAgain(event: ScrobbleEvent) {
  const title = (queries[event.id] ?? event.reviewTitle ?? '').trim();
  if (!title || title.length > 500 || manualSearchId) return;
  const current = revision;
  manualSearchId = event.id;
  selected = null;
  error = null;
  try {
    if (!(await hasDataConsent('tracker'))) {
      error = 'Allow tracker data permissions in Accounts before searching.';
      return;
    }
    const matches = await searchCandidates(event, title);
    if (!disposed && current === revision) {
      candidatesByEvent[event.id] = matches;
      if (!matches.length) error = 'No matches found. Try another title or connect a service.';
    }
  } catch {
    error = 'Unable to search for the corrected title.';
  } finally {
    manualSearchId = null;
  }
}

async function act(event: ScrobbleEvent, operation: () => Promise<void>) {
  busy = event.id;
  error = null;
  try {
    await operation();
  } catch {
    error = requiresUnitReview(event.lastError)
      ? 'Episode review changed or delivery is blocked. Select the title again to refresh.'
      : 'Unable to save confirmation. Please try again.';
  } finally {
    busy = null;
    await refresh();
  }
}

function choose(event: ScrobbleEvent, choice: ResolvedMedia) {
  const unit = requiresUnitReview(event.lastError);
  const basis = reviewedBasis;
  if (unit && !basis) return;
  selected = null;
  reviewedBasis = undefined;
  void act(event, () =>
    confirmChoice(event, choice, !unit && (remember[event.id] ?? true), unit ? basis : undefined),
  );
}

function decideRelease(event: ScrobbleEvent, decision: 'keep-local' | 'review-match') {
  if (busy !== null) return;
  void act(event, async () => {
    if (!(await (await applicationLedger()).reviewMangaRelease(event.id, decision))) {
      error = 'This release is no longer waiting for review. Check its current status in History.';
    }
  });
}

function discard(event: ScrobbleEvent) {
  void act(event, () => discardAsNotMedia(event));
}

onMount(() => {
  void refresh();
  const unsubscribe = onLocalChange(
    () => void refresh(),
    (key) => key === 'history' || key.startsWith('backends:'),
  );
  return () => {
    disposed = true;
    revision++;
    unsubscribe();
  };
});
</script>

{#if error}
  <p class="alert" role="alert">{error}</p>
{/if}

{#if pending.length > 0}
  <section class="card confirm">
    <div class="split">
      <h2>Needs confirmation</h2>
      <span class="badge warn">{pending.length}</span>
    </div>
    <p class="muted">
      Nothing has been sent. Review the capture below to decide what happens to it.
    </p>

    {#each pending as event (event.id)}
      <article>
        <p class="raw">{event.state.rawTitle}</p>
        {#if event.reviewTitle}<p class="muted">Review as: {event.reviewTitle}</p>{/if}
        <p class="muted">
          {kindLabel(event.state.kind)} · {connectorLabel(event.state.connectorId, event.state.url)}
        </p>
        {#if event.releaseReview === 'unreviewed'}
          <p><strong>Possible alternate release of chapter {event.state.chapter}</strong></p>
          <p class="muted">
            Another release has this chapter number, but a volume is missing. Keep this occurrence
            in History without syncing, or review a title match before sending it.
          </p>
          <button
            class="primary"
            disabled={busy !== null}
            onclick={() => decideRelease(event, 'keep-local')}
          >
            Keep this occurrence local
          </button>
          <button
            class="ghost"
            disabled={busy !== null}
            onclick={() => decideRelease(event, 'review-match')}
          >
            Review title match
          </button>
        {:else}
          {#if requiresUnitReview(event.lastError)}
            <p class="alert" role="status">
              {#if event.lastError === UNIT_NUMBER_REQUIRED}
                This destination needs a whole episode number. Nothing was queued.
              {:else if event.lastError === UNIT_SEASON_REQUIRED}
                This destination needs a whole season number. Nothing was queued.
              {:else}
                Episode numbering needs review. Nothing was queued.
              {/if}
              Fix the destination rule in Preferences, or correct this capture's episode before confirming
              the match again.
            </p>
            <button
              class="ghost"
              onclick={() =>
                void browser.tabs.create({
                  url: browser.runtime.getURL('/options.html?open=episode-numbering#preferences'),
                })}
            >
              Open episode rules
            </button>
          {/if}
          {#if event.state.kind !== 'movie'}
            <p class="muted">
              {#if event.state.kind === 'manga' || event.state.kind === 'novel'}
                Chapter {event.state.chapter ?? 'unknown'}
              {:else}
                {#if event.state.kind === 'show'}Season {event.state.season ?? 'unknown'} ·
                {/if}
                Episode {event.state.episode ?? 'unknown'}
              {/if}
            </p>
            {#if unitId === event.id}
              {#if event.state.kind === 'show'}
                <label
                  >Provider season <input
                    type="number"
                    min="0"
                    step="1"
                    bind:value={season}
                  /></label
                >
              {/if}
              {#if event.state.kind === 'show' || event.state.kind === 'anime'}
                <label
                  >Provider episode <input
                    type="number"
                    min="1"
                    step="1"
                    bind:value={episode}
                  /></label
                >
              {:else}
                <label
                  >Provider chapter <input
                    type="number"
                    min="1"
                    step="any"
                    bind:value={chapter}
                  /></label
                >
              {/if}
              <button class="ghost" disabled={busy !== null} onclick={() => void saveUnit(event)}
                >Save unit for this capture</button
              >
              <button class="ghost" onclick={() => (unitId = null)}>Cancel</button>
            {:else}
              <button class="ghost" disabled={busy !== null} onclick={() => editUnit(event)}
                >Correct episode or chapter…</button
              >
            {/if}
          {/if}
          {#if event.resolved}
            <!-- Only ever the optional tie-breaker's suggestion (CS-043), which is capped below the
               auto-resolve bar: nothing has been sent, and picking it is the user's decision. -->
            <p class="muted">
              Suggested: <strong>{event.resolved.title}</strong>, check the list below.
            </p>
          {/if}

          <form
            onsubmit={(e) => {
              e.preventDefault();
              void searchAgain(event);
            }}
          >
            <input
              aria-label="Search corrected title for {event.state.rawTitle}"
              placeholder="Search a different title"
              maxlength="500"
              value={queries[event.id] ?? event.reviewTitle ?? ''}
              oninput={(e) => (queries[event.id] = e.currentTarget.value)}
            />
            <button
              disabled={searching ||
                manualSearchId !== null ||
                !(queries[event.id] ?? event.reviewTitle)?.trim()}
            >
              Search
            </button>
          </form>
          {#if searching || manualSearchId === event.id}
            <p class="muted" role="status">Searching…</p>
          {:else if (candidatesByEvent[event.id] ?? []).length === 0}
            <p class="muted">No candidates found on the connected services.</p>
          {:else}
            <ul>
              {#each candidatesByEvent[event.id] as choice, idx (idx)}
                <li>
                  <button
                    class="candidate"
                    disabled={busy === event.id}
                    onclick={() => {
                      reviewedBasis = undefined;
                      selected = { id: event.id, choice, key: ++selectionCounter };
                    }}
                  >
                    <span class="candidate-title">
                      {choice.title}{choice.year ? ` (${choice.year})` : ''}
                    </span>
                    <span class="muted">{kindLabel(choice.kind)}</span>
                  </button>
                </li>
              {/each}
            </ul>
          {/if}

          {#if selected?.id === event.id}
            {#if requiresUnitReview(event.lastError)}
              <p class="muted">Review the numbers for {selected.choice.title} before queueing.</p>
              {#key selected.key}
                <EpisodeReviewPreview
                  entry={event}
                  selected={selected.choice}
                  onBasis={(value) => (reviewedBasis = value)}
                />
              {/key}
            {:else}
              <p class="muted">Send as {selected.choice.title}?</p>
            {/if}
            {#if event.releaseReview !== 'review-match' && !requiresUnitReview(event.lastError)}
              <label>
                <input
                  type="checkbox"
                  checked={remember[event.id] ?? true}
                  onchange={(e) => (remember[event.id] = e.currentTarget.checked)}
                />
                Remember this match
              </label>
            {/if}
            <button
              class="primary"
              disabled={busy !== null || (requiresUnitReview(event.lastError) && !reviewedBasis)}
              onclick={() => {
                if (selected?.id === event.id) choose(event, selected.choice);
              }}
              >{requiresUnitReview(event.lastError)
                ? 'Queue this occurrence'
                : 'Confirm and continue'}</button
            >
            <button class="ghost" onclick={() => (selected = null)}>Cancel</button>
          {/if}

          {#if event.releaseReview === 'review-match'}
            <button
              class="ghost"
              disabled={busy !== null}
              onclick={() => decideRelease(event, 'keep-local')}
            >
              Keep this occurrence local instead
            </button>
          {:else}
            <button
              class="ghost danger-text"
              disabled={busy === event.id}
              onclick={() => discard(event)}
            >
              Not media; never ask again
            </button>
          {/if}
        {/if}
      </article>
    {/each}
  </section>
{/if}

<style>
section p {
  margin: 0.3rem 0 0;
}

article {
  border-top: 1px solid var(--border);
  padding-top: 0.6rem;
  margin-top: 0.6rem;
}

.raw {
  margin: 0;
  font-weight: 650;
  overflow-wrap: anywhere;
}

ul {
  list-style: none;
  margin: 0.45rem 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
}

button.candidate {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  text-align: left;
}

.candidate-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.danger-text {
  color: var(--danger);
  padding-left: 0;
}
</style>
