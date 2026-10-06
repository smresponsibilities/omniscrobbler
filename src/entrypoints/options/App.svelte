<script lang="ts">
import { onMount } from 'svelte';
import {
  DEFAULT_TAB,
  OPTIONS_TABS,
  hashForTab,
  tabFromHash,
  type TabId,
} from '../../ui/navigation';
import Sites from './Sites.svelte';
import History from './History.svelte';
import Stats from './Stats.svelte';
import Accounts from './Accounts.svelte';
import Rules from './Rules.svelte';
import Ai from './Ai.svelte';
import Backup from './Backup.svelte';

// The hash is the router: a reload, the back button, and a shared link all land on the
// same tab without any extra state to keep in sync.
let tab = $state<TabId>(tabFromHash(location.hash));

onMount(() => {
  if (!location.hash) location.hash = hashForTab(DEFAULT_TAB);
  const onHashChange = () => (tab = tabFromHash(location.hash));
  window.addEventListener('hashchange', onHashChange);
  return () => window.removeEventListener('hashchange', onHashChange);
});
</script>

<div class="page">
  <header>
    <div>
      <h1>Content Scrobbler</h1>
      <p class="muted">
        Local-first: every scrobble is written to this browser first and only then sent to the
        services you connected.
      </p>
    </div>
  </header>

  <nav aria-label="Settings sections">
    {#each OPTIONS_TABS as item (item.id)}
      <a
        href={hashForTab(item.id)}
        class:active={tab === item.id}
        aria-current={tab === item.id ? 'page' : undefined}
      >
        {item.label}
      </a>
    {/each}
  </nav>

  <div class="panel">
    {#if tab === 'sites'}
      <Sites />
    {:else if tab === 'accounts'}
      <Accounts />
    {:else if tab === 'rules'}
      <Rules />
    {:else if tab === 'history'}
      <History />
    {:else if tab === 'stats'}
      <Stats />
    {:else if tab === 'ai'}
      <Ai />
    {:else}
      <Backup />
    {/if}
  </div>
</div>

<style>
.page {
  max-width: 720px;
  margin: 0 auto;
  padding: 1.25rem 1rem 3rem;
}

header {
  display: flex;
  justify-content: space-between;
  gap: 1rem;
  align-items: baseline;
}

header p {
  margin: 0.25rem 0 0;
}

nav {
  display: flex;
  flex-wrap: wrap;
  gap: 0.25rem;
  margin: 1rem 0;
  padding-bottom: 0.5rem;
  border-bottom: 1px solid var(--border);
}

nav a {
  text-decoration: none;
  color: var(--muted);
  font-weight: 550;
  font-size: 0.85rem;
  padding: 0.3rem 0.7rem;
  border-radius: 999px;
}

nav a:hover {
  background: var(--surface-2);
  color: var(--text);
}

nav a.active {
  background: var(--accent-soft);
  color: var(--accent);
}

.panel {
  display: flex;
  flex-direction: column;
  gap: 1rem;
}
</style>
