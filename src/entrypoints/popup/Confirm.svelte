<script lang="ts">
import { onMount } from 'svelte';
import { backendsFor } from '../../backends';
import { confirmChoice, discardAsNotMedia, listPending } from '../../core/confirmation';
import type { Backend, ResolvedMedia, ScrobbleEvent } from '../../types';

let pending = $state<ScrobbleEvent[]>([]);
// Candidates are re-fetched live when the popup opens, not stored with the event.
let candidatesByEvent = $state<Record<string, ResolvedMedia[]>>({});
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
  const entries = await Promise.all(
    pending.map(async (event) => [event.id, await searchCandidates(event)] as const),
  );
  candidatesByEvent = Object.fromEntries(entries);
}

function choose(event: ScrobbleEvent, choice: ResolvedMedia) {
  busy = event.id;
  void confirmChoice(event, choice).finally(() => refresh());
}

function discard(event: ScrobbleEvent) {
  busy = event.id;
  void discardAsNotMedia(event).finally(() => refresh());
}

onMount(refresh);
</script>

{#if pending.length > 0}
  <section>
    <h2>Needs confirmation</h2>
    {#each pending as event (event.id)}
      <article>
        <p class="raw">{event.state.rawTitle}</p>
        {#if (candidatesByEvent[event.id] ?? []).length === 0}
          <p class="meta">No candidates found.</p>
        {:else}
          <ul>
            {#each candidatesByEvent[event.id] as choice (choice.title)}
              <li>
                <button disabled={busy === event.id} onclick={() => choose(event, choice)}>
                  {choice.title}{choice.year ? ` (${choice.year})` : ''}
                </button>
              </li>
            {/each}
          </ul>
        {/if}
        <button class="danger" disabled={busy === event.id} onclick={() => discard(event)}>
          Not media
        </button>
      </article>
    {/each}
  </section>
{/if}

<style>
section {
  margin-top: 0.5rem;
}
h2 {
  font-size: 0.8rem;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: #b5651d;
}
article {
  border-top: 1px solid #eee;
  padding: 0.4rem 0;
}
.raw {
  margin: 0 0 0.25rem;
  font-weight: 600;
}
ul {
  list-style: none;
  padding: 0;
  margin: 0 0 0.25rem;
}
.meta,
.danger {
  color: #888;
  font-size: 0.8rem;
}
.danger {
  color: #b00;
}
</style>
