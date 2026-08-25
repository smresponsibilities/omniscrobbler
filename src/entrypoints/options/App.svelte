<script lang="ts">
import { onMount } from 'svelte';
import { connectors } from '../../connectors';
import { enableSite, disableSite, trackedSites } from '../../core/site-toggle';
import type { Connector } from '../../types';
import Sites from './Sites.svelte';
import History from './History.svelte';

// The two generic fallbacks are not opt-in sites; only curated site connectors list here.
const curated: Connector[] = connectors.filter(
  (connector) => connector.id !== 'generic-video' && connector.id !== 'generic-reading',
);

let enabled = $state<Record<string, boolean>>({});

async function refresh() {
  const registered = await trackedSites();
  enabled = Object.fromEntries(
    curated.map((connector) => [
      connector.id,
      connector.matches.some((pattern) => registered.includes(pattern)),
    ]),
  );
}

onMount(refresh);
</script>

<main>
  <h1>Content Scrobbler</h1>

  <section>
    <h2>Connectors</h2>
    {#if curated.length === 0}
      <p class="empty">
        No site connectors yet — the generic video and reading detectors work everywhere once you
        track a site.
      </p>
    {:else}
      <ul>
        {#each curated as connector (connector.id)}
          <li>
            <label>
              <input
                type="checkbox"
                checked={enabled[connector.id]}
                onchange={async (event) => {
                  if (event.currentTarget.checked) {
                    await Promise.all(connector.matches.map((pattern) => enableSite(pattern)));
                  } else {
                    await Promise.all(connector.matches.map((pattern) => disableSite(pattern)));
                  }
                  await refresh();
                }}
              />
              {connector.id}
            </label>
            <span class="meta">{connector.matches.join(', ')}</span>
          </li>
        {/each}
      </ul>
    {/if}
  </section>

  <Sites />
  <History />
</main>

<style>
main {
  max-width: 560px;
  margin: 0 auto;
  padding: 1rem;
  font-family: system-ui, sans-serif;
}
h2 {
  font-size: 0.85rem;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: #666;
}
ul {
  list-style: none;
  padding: 0;
}
li {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 0.5rem;
  padding: 0.25rem 0;
}
.empty {
  color: #666;
}
.meta {
  color: #888;
  font-size: 0.8rem;
}
</style>
