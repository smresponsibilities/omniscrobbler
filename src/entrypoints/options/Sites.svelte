<script lang="ts">
import { onMount } from 'svelte';
import { connectors } from '../../connectors';
import { onLocalChange } from '../../core/storage';
import {
  disableSite,
  enableSite,
  listGrantedSites,
  type GrantedSite,
} from '../../core/site-toggle';
import { connectorLabel, groupConnectors } from '../../ui/connector-groups';
import { formatRelativeTime } from '../../ui/format';

const groups = groupConnectors(connectors);

let sites = $state<GrantedSite[]>([]);
let registered = $state<string[]>([]);
let busy = $state<string | null>(null);

async function refresh() {
  sites = await listGrantedSites();
  registered = sites.map((site) => site.pattern);
}

function connectorEnabled(matches: readonly string[]): boolean {
  return matches.some((pattern) => registered.includes(pattern));
}

async function toggleConnector(id: string, matches: readonly string[], next: boolean) {
  busy = id;
  try {
    // Sequential, not parallel: each call may raise its own permission prompt, and a
    // connector can claim more than one origin.
    for (const pattern of matches) {
      if (next) await enableSite(pattern);
      else await disableSite(pattern);
    }
  } finally {
    busy = null;
    await refresh();
  }
}

async function revoke(pattern: string) {
  busy = pattern;
  try {
    await disableSite(pattern);
  } finally {
    busy = null;
    await refresh();
  }
}

onMount(() => {
  void refresh();
  // Synchronous return so Svelte removes the listener when the tab switcher unmounts this.
  return onLocalChange(() => void refresh());
});
</script>

<section class="card">
  <div class="split">
    <h2>Tracked sites</h2>
    <span class="muted">{sites.length}</span>
  </div>

  {#if sites.length === 0}
    <p class="empty">
      No sites tracked yet. Open a site in a tab and flip “Track this site” in the popup.
    </p>
  {:else}
    <ul>
      {#each sites as site (site.pattern)}
        <li>
          <span class="pattern" title={site.pattern}>{site.pattern}</span>
          <span class="muted">
            {site.lastRead ? `last read ${formatRelativeTime(site.lastRead)}` : 'never read'}
          </span>
          <button
            class="danger"
            disabled={busy === site.pattern}
            onclick={() => revoke(site.pattern)}
          >
            Revoke
          </button>
        </li>
      {/each}
    </ul>
    <p class="muted">
      “Never read” on a site you have been browsing usually means its connector broke.
    </p>
  {/if}
</section>

<section class="card">
  <h2>Curated connectors</h2>
  <p class="muted">
    One switch per service. Turning one on registers the extension on that site and asks for access
    to it; nothing is read until you say yes.
  </p>

  {#if groups.length === 0}
    <p class="empty">No site connectors installed.</p>
  {:else}
    {#each groups as group (group.id)}
      <h3>{group.label}</h3>
      <ul>
        {#each group.connectors as connector (connector.id)}
          <li>
            <label class="toggle">
              <input
                type="checkbox"
                checked={connectorEnabled(connector.matches)}
                disabled={busy === connector.id}
                onchange={(event) =>
                  toggleConnector(connector.id, connector.matches, event.currentTarget.checked)}
              />
              <span class="name">{connectorLabel(connector.id)}</span>
            </label>
            <span class="muted patterns" title={connector.matches.join(' ')}>
              {connector.matches.join(', ')}
            </span>
          </li>
        {/each}
      </ul>
    {/each}
  {/if}
</section>

<style>
p {
  margin: 0.4rem 0 0;
}

h3 {
  margin: 0.8rem 0 0.2rem;
  font-size: 0.8rem;
}

.toggle {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  cursor: pointer;
}

.toggle input {
  accent-color: var(--accent);
  cursor: inherit;
}

.name {
  font-weight: 550;
}

.pattern,
.patterns {
  font-family: var(--mono);
  font-size: 0.75rem;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pattern {
  flex: 1;
  max-width: 18rem;
}

.patterns {
  margin-left: auto;
  max-width: 20rem;
}
</style>
