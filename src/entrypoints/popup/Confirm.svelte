<script lang="ts">
import { onMount } from 'svelte';
import { backendsFor } from '../../backends';
import { confirmChoice, discardAsNotMedia, listPending } from '../../core/confirmation';
import { kindLabel } from '../../ui/format';
import type { Backend, ResolvedMedia, ScrobbleEvent } from '../../types';

let pending = $state<ScrobbleEvent[]>([]);
// Candidates are re-fetched live when the popup opens, not stored with the event.
let candidatesByEvent = $state<Record<string, ResolvedMedia[]>>({});
let searching = $state(false);
let busy = $state<string | null>(null);

async function searchCandidates(event: ScrobbleEvent): Promise<ResolvedMedia[]> {
  for (const backend of backendsFor(event.state.kind)) {
    if (!(await backend.isConnected().catch(() => false))) continue;
    try {
      return await backend.search(event.state.rawTitle, event.state.kind);
    } catch {
      continue; // a failing backend falls through to the next supporting one
    }
  }
  return [];
}

async function refresh() {
  pending = await listPending();
  if (pending.length === 0) {
    candidatesByEvent = {};
    return;
  }
  searching = true;
  const entries = await Promise.all(
    pending.map(async (event) => [event.id, await searchCandidates(event)] as const),
  );
  candidatesByEvent = Object.fromEntries(entries);
  searching = false;
}

function choose(event: ScrobbleEvent, choice: ResolvedMedia) {
  busy = event.id;
  void confirmChoice(event, choice).finally(refresh);
}

function discard(event: ScrobbleEvent) {
  busy = event.id;
  void discardAsNotMedia(event).finally(refresh);
}

onMount(refresh);
</script>

{#if pending.length > 0}
  <section class="card confirm">
    <div class="split">
      <h2>Needs confirmation</h2>
      <span class="badge warn">{pending.length}</span>
    </div>
    <p class="muted">
      These were not matched with enough confidence, so nothing was sent. Pick the right title once
      and the same page resolves itself from then on.
    </p>

    {#each pending as event (event.id)}
      <article>
        <p class="raw">{event.state.rawTitle}</p>
        <p class="muted">{kindLabel(event.state.kind)} · {event.state.connectorId}</p>
        {#if event.resolved}
          <!-- Only ever the optional tie-breaker's suggestion (CS-043), which is capped below the
               auto-resolve bar: nothing has been sent, and picking it is the user's decision. -->
          <p class="muted">
            Suggested: <strong>{event.resolved.title}</strong> — check the list below.
          </p>
        {/if}

        {#if searching}
          <p class="muted">Searching…</p>
        {:else if (candidatesByEvent[event.id] ?? []).length === 0}
          <p class="muted">No candidates found on the connected services.</p>
        {:else}
          <ul>
            {#each candidatesByEvent[event.id] as choice (choice.title)}
              <li>
                <button
                  class="candidate"
                  disabled={busy === event.id}
                  onclick={() => choose(event, choice)}
                >
                  <span class="candidate-title">
                    {choice.title}{choice.year ? ` (${choice.year})` : ''}
                  </span>
                  <span class="badge">{Math.round(choice.confidence * 100)}% match</span>
                </button>
              </li>
            {/each}
          </ul>
        {/if}

        <button
          class="ghost danger-text"
          disabled={busy === event.id}
          onclick={() => discard(event)}
        >
          Not media — never ask again
        </button>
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
