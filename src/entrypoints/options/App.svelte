<script lang="ts">
import { onMount } from 'svelte';
import { connectors } from '../../connectors';
import { enableSite, disableSite, trackedSites } from '../../core/site-toggle';
import type { Connector } from '../../types';
import Sites from './Sites.svelte';
import History from './History.svelte';
import Accounts from './Accounts.svelte';
import Rules from './Rules.svelte';
import { exportStore, importStore, type BackupFile } from '../../core/backup';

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

async function downloadBackup() {
  const backup = await exportStore();
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' }),
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = `content-scrobbler-backup-${new Date().toISOString().slice(0, 10)}.json`;
  link.click();
  URL.revokeObjectURL(url);
}

async function uploadBackup(file: File) {
  const backup = JSON.parse(await file.text()) as BackupFile;
  try {
    await importStore(backup);
    await refresh();
  } catch (error) {
    alert(`Import failed: ${(error as Error).message}`);
  }
}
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

  <section>
    <h2>Backup</h2>
    <p class="meta">
      Export or restore your entire local history. Import merges by entry id and never overwrites
      newer local data.
    </p>
    <button onclick={downloadBackup}>Export…</button>
    <label class="file">
      <input
        type="file"
        accept="application/json,.json"
        style="display:none"
        onchange={(event) => {
          const file = event.currentTarget.files?.[0];
          if (file) void uploadBackup(file);
          event.currentTarget.value = '';
        }}
      />
      Import…
    </label>
  </section>

  <Sites />
  <History />
  <Accounts />
  <Rules />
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
.file {
  display: inline-block;
  cursor: pointer;
  margin-left: 0.5rem;
}
</style>
