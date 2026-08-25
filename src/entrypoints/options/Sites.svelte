<script lang="ts">
import { onMount } from 'svelte';
import { browser } from 'wxt/browser';
import { disableSite, listGrantedSites, type GrantedSite } from '../../core/site-toggle';

let sites = $state<GrantedSite[]>([]);

function when(timestamp?: number): string {
  if (!timestamp) return 'never read';
  return `last read ${new Date(timestamp).toLocaleString()}`;
}

async function refresh() {
  sites = await listGrantedSites();
}

onMount(async () => {
  await refresh();
  browser.storage.onChanged.addListener((_changes, area) => {
    // lastRead:* stamps land in local storage; refresh so breakage becomes visible.
    if (area === 'local') void refresh();
  });
});
</script>

<section>
  <h2>Tracked sites</h2>
  {#if sites.length === 0}
    <p class="empty">No sites tracked. Use "Track this site" in the popup while browsing.</p>
  {:else}
    <ul>
      {#each sites as site (site.pattern)}
        <li>
          <span>{site.pattern}</span>
          <span class="meta">{when(site.lastRead)}</span>
          <button onclick={() => disableSite(site.pattern).then(refresh)}>Revoke</button>
        </li>
      {/each}
    </ul>
  {/if}
</section>

<style>
section {
  margin-top: 1.5rem;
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
  gap: 0.75rem;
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
