<script lang="ts">
import { onMount } from 'svelte';
import { onLocalChange } from '../../core/storage';
import { reconcileSiteRegistrations } from '../../core/site-registration';
import {
  buildGrantBannerPattern,
  disableSite,
  enableSites,
  listGrantedSites,
  normalizeCustomSitePattern,
  permissionPattern,
  type GrantedSite,
} from '../../core/site-toggle';
import {
  SITE_CATEGORIES,
  filterSiteCatalog,
  groupSiteCatalog,
  type SiteCategoryId,
} from '../../core/site-catalog';
import {
  loadCommunityRepository,
  refreshCommunityRepository,
  saveCommunityRepository,
  verifySignature,
  type CommunityConnectorRepository,
} from '../../core/community-connector-repository';
import { formatRelativeTime } from '../../ui/format';

const allGroups = groupSiteCatalog();

let sites = $state<GrantedSite[]>([]);
let registered = $state<string[]>([]);
let busy = $state<string | null>(null);
let searchQuery = $state('');
/** "video" groups the video-facing categories so the initial load is focused and scannable. */
let activeCategory = $state<SiteCategoryId | 'all' | 'video'>('video');
let pendingGrant = $state<string | null>(null);
let grantWorking = $state(false);
let grantError = $state('');

const grantLabel = $derived.by(() =>
  pendingGrant ? (grantWorking ? 'Requesting…' : `Allow ${pendingGrant}`) : '',
);

let repoUrl = $state('');
let repoKey = $state('');
let repoState = $state<CommunityConnectorRepository | null>(null);
let repoStatus = $state('');
let repoError = $state('');
let customSite = $state('');
let customSiteError = $state('');

const VIDEO_CATEGORIES: SiteCategoryId[] = ['video-platforms', 'movies-tv', 'anime'];

const visibleGroups = $derived(
  filterSiteCatalog(
    activeCategory === 'video'
      ? allGroups.filter((group) => VIDEO_CATEGORIES.includes(group.id))
      : allGroups,
    searchQuery,
    activeCategory === 'video' ? 'all' : activeCategory,
  ),
);
const verifiedCommunityCount = $derived(
  repoState
    ? repoState.connectors.filter(
        (c) => Boolean(c.signature) && verifySignature(repoState!, c.id, c.signature!),
      ).length
    : 0,
);

async function refresh() {
  sites = await listGrantedSites();
  registered = sites.map((site) => site.pattern);
}

function siteEnabled(patterns: readonly string[]): boolean {
  return patterns.some((pattern) => registered.includes(permissionPattern(pattern)));
}

async function toggleSite(id: string, patterns: readonly string[], next: boolean) {
  busy = id;
  try {
    if (next) {
      await enableSites(patterns);
    } else {
      for (const pattern of patterns) {
        await disableSite(pattern);
      }
    }
  } finally {
    busy = null;
    await refresh();
  }
}

async function enableCategory(categoryId: SiteCategoryId, patterns: readonly string[]) {
  busy = `cat:${categoryId}`;
  try {
    await enableSites(patterns);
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

async function addCustomSite(event: SubmitEvent) {
  event.preventDefault();
  customSiteError = '';
  const pattern = normalizeCustomSitePattern(customSite);
  if (!pattern) {
    customSiteError = 'Enter a valid host, URL, or match pattern (e.g. https://example.com).';
    return;
  }
  busy = 'custom-site';
  try {
    const granted = await enableSites([pattern]);
    if (!granted) {
      customSiteError = 'Permission denied for that site.';
      return;
    }
    customSite = '';
  } finally {
    busy = null;
    await refresh();
  }
}

async function loadRepo() {
  repoError = '';
  repoStatus = '';
  if (!repoUrl.trim()) {
    repoError = 'Enter a repository JSON URL.';
    return;
  }
  busy = 'community-repo';
  try {
    const repo = await refreshCommunityRepository(repoUrl.trim(), repoKey);
    repoState = repo;
    const valid = repo.connectors.filter(
      (c) => Boolean(c.signature) && verifySignature(repo, c.id, c.signature!),
    ).length;
    repoStatus = `Loaded ${valid} verified connector(s) (${repo.connectors.length} total).`;
  } catch (err) {
    repoError = err instanceof Error ? err.message : String(err);
  } finally {
    busy = null;
  }
}

async function clearRepo() {
  await saveCommunityRepository(null);
  repoState = null;
  repoUrl = '';
  repoKey = '';
  repoStatus = 'Cleared community repository.';
  repoError = '';
}

/**
 * The popup ships the user here with `?grant=<pattern>` when the origin is not granted yet,
 * because Chrome closes the ephemeral popup on permissions.request(). The Allow button below
 * runs inside a real user click, which is the only context Chrome accepts for the prompt.
 */
async function allowGrant() {
  if (!pendingGrant) return;
  grantWorking = true;
  grantError = '';
  try {
    const granted = await enableSites([pendingGrant]);
    if (!granted) {
      grantError = 'Permission denied for that site.';
      return;
    }
    await reconcileSiteRegistrations();
    await refresh();
    clearGrantQuery();
  } catch (err) {
    grantError = err instanceof Error ? err.message : String(err);
  } finally {
    grantWorking = false;
  }
}

function clearGrantQuery() {
  pendingGrant = null;
  if (typeof window !== 'undefined') {
    const url = new URL(window.location.href);
    url.searchParams.delete('grant');
    window.history.replaceState(null, '', url.toString());
  }
}

onMount(() => {
  pendingGrant = buildGrantBannerPattern(typeof location !== 'undefined' ? location.search : '');
  void (async () => {
    await reconcileSiteRegistrations();
    await refresh();
    const existingRepo = await loadCommunityRepository();
    if (existingRepo) {
      repoState = existingRepo;
      repoUrl = existingRepo.url;
      repoKey = existingRepo.publicKey ?? '';
    }
  })();
  // Synchronous return so Svelte removes the listener when the tab switcher unmounts this.
  return onLocalChange(() => void refresh());
});
</script>

{#if pendingGrant}
  <section class="card grant-banner" aria-label="Grant site permission">
    <div class="grant-copy">
      <h2>Allow permission</h2>
      <p class="muted mono pattern" title={pendingGrant}>{pendingGrant}</p>
      <p class="muted">
        Granting access lets this site be tracked immediately, without reloading the page.
      </p>
    </div>
    <button class="primary" disabled={grantWorking} onclick={allowGrant}>{grantLabel}</button>
    {#if grantError}
      <p class="alert danger" role="alert">{grantError}</p>
    {/if}
  </section>
{/if}

<section class="card">
  <div class="split">
    <h2>Tracked sites</h2>
    <span class="muted">{sites.length}</span>
  </div>

  {#if sites.length === 0}
    <p class="empty">
      No sites tracked yet. Enable sites from the preloaded lists below or flip “Track this site” in
      the popup.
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

  <form class="repo-actions" onsubmit={addCustomSite}>
    <input
      type="text"
      aria-label="Custom site URL or pattern"
      placeholder="Add custom site (e.g. http://127.0.0.1/* or example.com)"
      bind:value={customSite}
      style="flex:1"
    />
    <button type="submit" disabled={busy === 'custom-site'}>Add site</button>
  </form>
  {#if customSiteError}<p class="error">{customSiteError}</p>{/if}
</section>

<section class="card">
  <div class="split">
    <h2>Preloaded site lists</h2>
    <span class="muted">{allGroups.reduce((n, g) => n + g.sites.length, 0)} sites</span>
  </div>
  <p class="muted">
    Opt-in per site or category. Turning one on asks for access to that origin and starts tracking
    immediately.
  </p>

  <div class="controls">
    <input
      type="search"
      placeholder="Filter preloaded sites…"
      aria-label="Filter preloaded sites"
      bind:value={searchQuery}
    />
    <div class="pills" role="tablist" aria-label="Site categories">
      <button
        class:active-pill={activeCategory === 'video'}
        onclick={() => (activeCategory = 'video')}
      >
        Video
      </button>
      <button class:active-pill={activeCategory === 'all'} onclick={() => (activeCategory = 'all')}>
        All
      </button>
      {#each SITE_CATEGORIES as cat (cat.id)}
        <button
          class:active-pill={activeCategory === cat.id}
          onclick={() => (activeCategory = cat.id)}
        >
          {cat.label}
        </button>
      {/each}
    </div>
  </div>

  {#if visibleGroups.length === 0}
    <p class="empty">No preloaded sites match that filter.</p>
  {:else}
    {#each visibleGroups as group (group.id)}
      <div class="group-head">
        <h3>{group.label}</h3>
        <button
          class="ghost small"
          disabled={busy === `cat:${group.id}`}
          onclick={() =>
            enableCategory(
              group.id,
              group.sites.flatMap((s) => s.patterns),
            )}
        >
          Enable all ({group.sites.length})
        </button>
      </div>
      <ul class="site-list">
        {#each group.sites as site (site.id)}
          <li>
            <label class="toggle">
              <input
                type="checkbox"
                checked={siteEnabled(site.patterns)}
                disabled={busy === site.id}
                onchange={(event) =>
                  toggleSite(site.id, site.patterns, event.currentTarget.checked)}
              />
              <span class="knob-track" aria-hidden="true"><span class="knob"></span></span>
              <span class="name">{site.label}</span>
            </label>
            <span class="badge grad">{site.connectorType}</span>
            <span class="muted patterns" title={site.patterns.join(' ')}>
              {site.patterns.join(', ')}
            </span>
          </li>
        {/each}
      </ul>
    {/each}
  {/if}
</section>

<details class="card repo-fold" open={Boolean(repoState)}>
  <summary>Community connector repository</summary>
  <p class="muted">
    Optional signed JSON connector feed for sites outside the preloaded lists. Only connectors with
    a valid signature are loaded.
  </p>
  <div class="repo-form">
    <label class="field">
      Repository JSON URL
      <input
        type="url"
        placeholder="https://example.com/connectors.json"
        bind:value={repoUrl}
        disabled={busy === 'community-repo'}
      />
    </label>
    <label class="field">
      Public / signing key (optional)
      <input
        type="text"
        placeholder="Default pinned key"
        bind:value={repoKey}
        disabled={busy === 'community-repo'}
      />
    </label>
    <div class="repo-actions">
      <button class="primary" disabled={busy === 'community-repo'} onclick={loadRepo}>
        {busy === 'community-repo' ? 'Loading…' : 'Load repository'}
      </button>
      {#if repoState}
        <button class="ghost" onclick={clearRepo}>Clear</button>
        <span class="badge ok">{verifiedCommunityCount} verified</span>
      {/if}
    </div>
    {#if repoStatus}
      <p class="alert" role="status">{repoStatus}</p>
    {/if}
    {#if repoError}
      <p class="alert danger" role="alert">{repoError}</p>
    {/if}
  </div>
</details>

<style>
p {
  margin: 0.4rem 0 0;
}

.grant-banner {
  display: flex;
  align-items: center;
  gap: 0.8rem;
  flex-wrap: wrap;
  border-color: color-mix(in srgb, var(--accent) 45%, var(--border));
}

.grant-banner .grant-copy {
  flex: 1;
  min-width: 14rem;
}

.grant-banner h2 {
  color: var(--accent);
}

.grant-banner .pattern {
  font-size: 0.7rem;
  overflow-wrap: anywhere;
}

.repo-fold {
  padding: 0;
  overflow: hidden;
}

.repo-fold summary {
  cursor: pointer;
  font-weight: 600;
  padding: 0.75rem;
}

.repo-fold > p,
.repo-fold > .repo-form {
  margin-left: 0.75rem;
  margin-right: 0.75rem;
}

.repo-form {
  padding-bottom: 0.75rem;
}

/* Accessible switch: the input stays in the tab order and drives a visual track. */
.toggle input {
  position: absolute;
  opacity: 0;
  width: 1px;
  height: 1px;
}

.knob-track {
  position: relative;
  width: 30px;
  height: 18px;
  border-radius: 999px;
  background: var(--surface-2);
  border: 1px solid var(--border);
  transition: background-color 120ms ease;
  flex: none;
}

.knob {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 12px;
  height: 12px;
  border-radius: 999px;
  background: var(--muted);
  transition:
    transform 120ms ease,
    background-color 120ms ease;
}

.toggle input:checked + .knob-track {
  background: var(--accent-soft);
  border-color: var(--accent);
}

.toggle input:checked + .knob-track > .knob {
  transform: translateX(12px);
  background: var(--accent);
}

.toggle input:focus-visible + .knob-track {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}

.toggle input:disabled + .knob-track {
  opacity: 0.55;
}

.badge.grad {
  background: linear-gradient(135deg, var(--accent-soft), var(--surface-2));
  color: var(--accent);
  border: 1px solid var(--border);
}

.controls {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  margin-top: 0.6rem;
}

.pills {
  display: flex;
  flex-wrap: wrap;
  gap: 0.35rem;
}

.pills button {
  font-size: 0.78rem;
  padding: 0.2rem 0.55rem;
  border-radius: 999px;
}

.pills button.active-pill {
  background: var(--accent-soft);
  border-color: var(--accent);
  color: var(--accent);
}

.group-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 0.9rem;
  padding-bottom: 0.25rem;
  border-bottom: 1px solid var(--border);
}

h3 {
  margin: 0;
  font-size: 0.82rem;
}

.small {
  font-size: 0.75rem;
  padding: 0.15rem 0.45rem;
}

ul {
  list-style: none;
  padding: 0;
  margin: 0.25rem 0 0;
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
}

li {
  display: flex;
  align-items: center;
  gap: 0.5rem;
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
  max-width: 18rem;
}

.repo-form {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  margin-top: 0.6rem;
}

.repo-actions {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}
</style>
