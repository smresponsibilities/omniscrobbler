<script lang="ts">
import { onMount, tick } from 'svelte';
import SitePolicies from './SitePolicies.svelte';
import CustomVideoWizard from './CustomVideoWizard.svelte';
import { browser } from 'wxt/browser';
import { onLocalChange } from '../../core/storage';
import {
  forgetLostSiteAccess,
  reconcileSiteRegistrations,
  sitesNeedingAccess,
} from '../../core/site-registration';
import {
  buildGrantBannerPattern,
  disableSite,
  enableSites,
  inspectSiteAccess,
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
import { formatRelativeTime } from '../../ui/format';

const allGroups = groupSiteCatalog();

let sites = $state<GrantedSite[]>([]);
let registered = $state<string[]>([]);
let needsRepair = $state<string[]>([]);
let recovery = $state<string[]>([]);
let recoveryOpen = $state(false);
let loading = $state(true);
let accessReady = $state(false);
let accessVersion = 0;
let accessError = $state('');
let busy = $state<string | null>(null);
let searchQuery = $state('');
let catalogFilter = $state<HTMLInputElement>();
let activeCategory = $state<SiteCategoryId | 'all'>('all');
let expandedGroup = $state<SiteCategoryId | null>(null);
let trackedOpen = $state(false);
let manageTrackedButton = $state<HTMLButtonElement>();
let recoveryButton = $state<HTMLButtonElement>();
let websiteAddress = $state<HTMLInputElement>();
let disposed = false;
const PAGE_SIZE = 12;
let trackedLimit = $state(PAGE_SIZE);
let groupLimits = $state<Partial<Record<SiteCategoryId, number>>>({});
let actionError = $state('');
let pendingGrant = $state<string | null>(null);
let grantWorking = $state(false);
let grantError = $state('');

const grantLabel = $derived.by(() =>
  pendingGrant ? (grantWorking ? 'Requesting…' : `Allow ${pendingGrant}`) : '',
);

let customSite = $state('');
let customSiteError = $state('');
let customSiteInvalid = $state(false);
const customSitePattern = $derived(normalizeCustomSitePattern(customSite));
const customSiteDescription = $derived(
  [
    'custom-site-scope',
    customSitePattern ? 'custom-site-preview' : '',
    customSiteError ? 'custom-site-error' : '',
  ]
    .filter(Boolean)
    .join(' '),
);

function clearCustomSiteFeedback() {
  customSiteError = '';
  customSiteInvalid = false;
}

const visibleGroups = $derived(
  filterSiteCatalog(allGroups, searchQuery, searchQuery.trim() ? 'all' : activeCategory),
);

function findSupportedSite() {
  catalogFilter?.focus({ preventScroll: true });
  catalogFilter?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
}

function selectCategory(category: SiteCategoryId | 'all') {
  activeCategory = category;
  expandedGroup = category === 'all' ? null : category;
  groupLimits = {};
}

function toggleGroup(category: SiteCategoryId) {
  expandedGroup = expandedGroup === category ? null : category;
  groupLimits = {};
}

function displayHost(pattern: string): string {
  return pattern.replace(/^(?:\*|https?):\/\/(?:\*\.)?/, '').replace(/\/\*$/, '');
}

async function refresh() {
  const version = ++accessVersion;
  try {
    const [current, missing] = await Promise.all([inspectSiteAccess(), sitesNeedingAccess()]);
    if (version !== accessVersion) return;
    sites = current.sites;
    needsRepair = current.needsRepair;
    recovery = missing;
    registered = current.sites.map((site) => site.pattern);
    accessReady = true;
    accessError = '';
  } catch {
    if (version !== accessVersion) return;
    accessReady = false;
    accessError = 'Unable to verify site access. Retry loading before changing permissions.';
  }
}

async function reloadSiteAccess() {
  loading = true;
  accessReady = false;
  accessVersion++;
  try {
    await reconcileSiteRegistrations();
    await refresh();
  } catch {
    accessError = 'Unable to load site access. Retry before changing permissions.';
  } finally {
    loading = false;
  }
}

function siteEnabled(patterns: readonly string[]): boolean {
  return patterns.every((pattern) => registered.includes(permissionPattern(pattern)));
}

async function toggleSite(
  id: string,
  patterns: readonly string[],
  next: boolean,
  control: HTMLInputElement,
) {
  if (!accessReady || busy || grantWorking) return;
  const opener = document.activeElement === control ? control : undefined;
  busy = id;
  actionError = '';
  try {
    if (next) {
      if (!(await enableSites(patterns))) actionError = 'Permission was not granted.';
    } else {
      for (const pattern of patterns) {
        await disableSite(pattern);
      }
    }
  } catch {
    actionError = 'Could not update site access. Try again.';
  } finally {
    await refresh().finally(() => (busy = null));
    await returnScopeFocus(opener, false, () => catalogFilter);
  }
}

async function enableCategory(categoryId: SiteCategoryId, patterns: readonly string[]) {
  if (!accessReady || busy || grantWorking) return;
  busy = `cat:${categoryId}`;
  actionError = '';
  try {
    if (!(await enableSites(patterns))) actionError = 'Permission was not granted.';
  } catch {
    actionError = 'Could not update category access. Try again.';
  } finally {
    await refresh();
    busy = null;
  }
}

async function returnScopeFocus(
  opener: HTMLButtonElement | HTMLInputElement | undefined,
  removed: boolean,
  disclosure: () => HTMLButtonElement | HTMLInputElement | undefined,
) {
  if (!opener) return;
  await tick();
  if (disposed || (document.activeElement !== document.body && document.activeElement !== opener))
    return;
  // Storage notifications can replace this row after the action's refresh returns.
  // Target a non-destructive control after success even if the old row is still visible.
  const destination = !removed && opener.isConnected ? opener : (disclosure() ?? websiteAddress);
  destination?.focus();
}

async function revoke(pattern: string, control: HTMLButtonElement) {
  if (!accessReady || busy || grantWorking) return;
  const opener = document.activeElement === control ? control : undefined;
  busy = pattern;
  actionError = '';
  let removed = false;
  try {
    await disableSite(pattern);
    removed = true;
  } catch {
    actionError = 'Could not revoke site access. Try again.';
  } finally {
    await refresh();
    busy = null;
    await returnScopeFocus(opener, removed, () =>
      sites.some((site) => site.pattern !== pattern) ? manageTrackedButton : undefined,
    );
  }
}

async function forgetRecoverySuggestion(pattern: string, control: HTMLButtonElement) {
  if (!accessReady || busy || grantWorking) return;
  const opener = document.activeElement === control ? control : undefined;
  busy = pattern;
  actionError = '';
  let removed = false;
  try {
    await forgetLostSiteAccess(pattern);
    removed = true;
  } catch {
    actionError = 'Could not dismiss the access reminder. Try again.';
  } finally {
    await refresh();
    busy = null;
    await returnScopeFocus(opener, removed, () =>
      recovery.some((origin) => origin !== pattern) ? recoveryButton : undefined,
    );
  }
}

async function repairTracking() {
  if (!accessReady || busy || grantWorking || needsRepair.length === 0) return;
  busy = 'site-registration-repair';
  actionError = '';
  try {
    await reconcileSiteRegistrations();
    await refresh();
    if (accessReady && needsRepair.length > 0)
      actionError = 'Some browser registrations are still missing or outdated. Try again.';
  } catch {
    actionError = 'Could not repair tracking. Existing History has not changed.';
  } finally {
    busy = null;
  }
}

async function restoreAccess(pattern: string, control: HTMLButtonElement) {
  if (!accessReady || busy || grantWorking) return;
  const opener = document.activeElement === control ? control : undefined;
  busy = pattern;
  actionError = '';
  let restored = false;
  try {
    restored = await enableSites([pattern]);
    if (!restored) actionError = 'Access was not restored.';
  } catch {
    actionError = 'Unable to restore access. Try again.';
  } finally {
    await refresh().finally(() => (busy = null));
    await returnScopeFocus(opener, restored, () =>
      recovery.some((origin) => origin !== pattern) ? recoveryButton : manageTrackedButton,
    );
  }
}

async function addCustomSite(event: SubmitEvent) {
  event.preventDefault();
  if (!accessReady || busy || grantWorking) return;
  clearCustomSiteFeedback();
  // The same normalized value is shown to the user and sent to the browser.
  const pattern = customSitePattern;
  if (!pattern) {
    customSiteInvalid = true;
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
  } catch {
    customSiteError = 'Unable to enable this site. Try again.';
  } finally {
    await refresh().finally(() => (busy = null));
  }
}

/**
 * The popup ships the user here with `?grant=<pattern>` when the origin is not granted yet,
 * because Chrome closes the ephemeral popup on permissions.request(). The Allow button below
 * runs inside a real user click, which is the only context Chrome accepts for the prompt.
 */
async function allowGrant() {
  if (!pendingGrant || !accessReady || busy || grantWorking) return;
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
    if (accessReady) clearGrantQuery();
    else grantError = 'Access could not be verified. Retry loading.';
  } catch {
    grantError = 'Unable to update site access. Check browser permissions before retrying.';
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
  void reloadSiteAccess();
  // Synchronous return so Svelte removes the listener when the tab switcher unmounts this.
  const unsubscribe = onLocalChange(() => {
    if (!loading && accessReady) void refresh();
  });
  const onRemoved = () =>
    void reconcileSiteRegistrations()
      .then(refresh)
      .catch(() => {
        accessReady = false;
        accessError = 'Unable to reconcile site access. Reload before changing permissions.';
      });
  const onVisible = () => {
    if (document.visibilityState === 'visible' && !loading && accessReady) void refresh();
  };
  document.addEventListener('visibilitychange', onVisible);
  browser.permissions.onRemoved.addListener(onRemoved);
  return () => {
    disposed = true;
    document.removeEventListener('visibilitychange', onVisible);
    unsubscribe();
    browser.permissions.onRemoved.removeListener(onRemoved);
  };
});
</script>

{#if pendingGrant}
  <section class="card grant-banner" aria-label="Grant site permission">
    <div class="grant-copy">
      <h2>Allow permission</h2>
      <p class="scope-pattern" title={pendingGrant}>{pendingGrant}</p>
      <p class="muted">
        Allow access in the browser, then return to the site and start playback or open a chapter.
        Reload that page if activity does not appear.
      </p>
    </div>
    <button
      class="primary grant-action"
      disabled={!accessReady || busy !== null || grantWorking}
      onclick={allowGrant}>{grantLabel}</button
    >
    {#if grantError}
      <p class="alert danger" role="alert">{grantError}</p>
    {/if}
  </section>
{/if}

<section class="card">
  <div class="split">
    <h2>Tracked sites</h2>
    <span class="muted">{loading ? '…' : sites.length}</span>
  </div>

  {#if accessReady && needsRepair.length > 0}
    <p class="alert" role="status">
      {needsRepair.length === 1 ? 'One enabled site is' : `${needsRepair.length} enabled sites are`}
      missing a browser registration or using an outdated one. Repair tracking without granting new access.
    </p>
    <button class="ghost" disabled={busy !== null || grantWorking} onclick={repairTracking}
      >Repair tracking</button
    >
  {/if}

  {#if recovery.length > 0}
    <p class="alert" role="status">
      {recovery.length} previously enabled origin(s) lost browser permission. Use Restore access below
      to enable tracking again. Forget dismisses only the reminder; it does not change browser permissions.
    </p>
    <button
      class="ghost"
      aria-expanded={recoveryOpen}
      bind:this={recoveryButton}
      onclick={() => (recoveryOpen = !recoveryOpen)}
    >
      {recoveryOpen ? 'Hide access recovery' : 'Review lost access'}
    </button>
    {#if recoveryOpen}
      <ul>
        {#each recovery.slice(0, PAGE_SIZE) as origin (origin)}
          <li class="scope-row">
            <span class="scope-pattern" title={origin}>{origin}</span>
            <button
              disabled={!accessReady || busy !== null || grantWorking}
              aria-label={`Restore access for ${origin}`}
              onclick={(event) => restoreAccess(origin, event.currentTarget)}
            >
              Restore access
            </button>
            <button
              class="ghost"
              disabled={!accessReady || busy !== null || grantWorking}
              aria-label={`Forget recovery for ${origin}`}
              onclick={(event) => forgetRecoverySuggestion(origin, event.currentTarget)}
            >
              Forget
            </button>
          </li>
        {/each}
      </ul>
      {#if recovery.length > PAGE_SIZE}
        <p class="muted">More origins appear as you resolve these.</p>
      {/if}
    {/if}
  {/if}

  {#if loading}
    <p class="muted" role="status">Loading site access…</p>
  {:else if !accessReady}
    <p role="alert">{accessError}</p>
    <button class="ghost" onclick={reloadSiteAccess}>Retry loading site access</button>
  {:else if sites.length === 0 && needsRepair.length === 0}
    <div class="empty site-onboarding">
      <p>No sites tracked yet.</p>
      <div>
        <button
          class="primary"
          type="button"
          aria-controls="preloaded-site-lists"
          onclick={findSupportedSite}>Find a supported site</button
        >
      </div>
      <ol>
        <li>Pick a listed site or enter its address below.</li>
        <li>Allow access when the browser asks.</li>
        <li>Play a video or open a chapter, then check <a href="#history">History</a>.</li>
      </ol>
      <p>No account is needed for local History.</p>
    </div>
  {:else if sites.length > 0}
    <button
      class="ghost"
      aria-expanded={trackedOpen}
      bind:this={manageTrackedButton}
      onclick={() => {
        trackedOpen = !trackedOpen;
        trackedLimit = PAGE_SIZE;
      }}
    >
      {trackedOpen ? 'Hide tracked sites' : 'Manage tracked sites'} ({sites.length})
    </button>
    {#if trackedOpen}
      <ul>
        {#each sites.slice(0, trackedLimit) as site (site.pattern)}
          <li class="scope-row">
            <span class="scope-pattern" title={site.pattern}>{site.pattern}</span>
            <span class="muted">
              {site.lastActivity
                ? `last recorded activity ${formatRelativeTime(site.lastActivity)}`
                : 'No recorded activity yet'}
            </span>
            <button
              class="danger"
              disabled={!accessReady || busy !== null || grantWorking}
              aria-label={`Revoke ${site.pattern}`}
              onclick={(event) => revoke(site.pattern, event.currentTarget)}
            >
              Revoke
            </button>
          </li>
        {/each}
      </ul>
      {#if sites.length > trackedLimit}
        <button class="ghost" onclick={() => (trackedLimit += PAGE_SIZE)}>
          Show more tracked sites ({sites.length - trackedLimit} remaining)
        </button>
      {/if}
      <p class="muted">Last activity appears when supported content is detected.</p>
    {/if}
  {/if}

  <form class="custom-site-form" onsubmit={addCustomSite}>
    <label for="custom-site-address">Website address</label>
    <p class="muted" id="custom-site-scope">
      Access applies to every page and port on the matching site, not just the link you paste.
    </p>
    <div class="custom-site-entry">
      <input
        id="custom-site-address"
        bind:this={websiteAddress}
        type="text"
        inputmode="url"
        autocomplete="off"
        autocapitalize="none"
        spellcheck={false}
        aria-describedby={customSiteDescription}
        aria-invalid={customSiteInvalid || undefined}
        placeholder="example.com"
        bind:value={customSite}
        oninput={clearCustomSiteFeedback}
        disabled={!accessReady || busy !== null || grantWorking}
      />
      <button type="submit" disabled={!accessReady || busy !== null || grantWorking}
        >Add site</button
      >
    </div>
    {#if customSitePattern}
      <p class="request-scope" id="custom-site-preview">
        Browser request: <code>{customSitePattern}</code>
      </p>
    {/if}
    {#if customSiteError}
      <p class="error" id="custom-site-error" role="alert">{customSiteError}</p>
    {/if}
  </form>
  {#if actionError}<p class="error" role="alert">{actionError}</p>{/if}
</section>

<section class="card" id="preloaded-site-lists">
  <div class="split">
    <h2>Preloaded site lists</h2>
    <span class="muted">{allGroups.reduce((n, g) => n + g.sites.length, 0)} sites</span>
  </div>
  <p class="muted">
    Choose a category or search for a site. Access does not guarantee that every player or reader
    works.
  </p>

  <div class="controls">
    <input
      type="search"
      placeholder="Filter preloaded sites…"
      aria-label="Filter preloaded sites"
      bind:this={catalogFilter}
      bind:value={searchQuery}
      oninput={() => (groupLimits = {})}
    />
    {#if searchQuery.trim()}
      <p class="muted">Searching all categories.</p>
    {/if}
    <div class="pills" role="group" aria-label="Site categories">
      <button
        class:active-pill={activeCategory === 'all'}
        aria-pressed={activeCategory === 'all'}
        onclick={() => selectCategory('all')}
      >
        All
      </button>
      {#each SITE_CATEGORIES as cat (cat.id)}
        <button
          class:active-pill={activeCategory === cat.id}
          aria-pressed={activeCategory === cat.id}
          onclick={() => selectCategory(cat.id)}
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
      {@const enabledCount = group.sites.filter((site) => siteEnabled(site.patterns)).length}
      {@const searching = searchQuery.trim().length > 0}
      {@const open = expandedGroup === group.id || searching}
      {@const limit = groupLimits[group.id] ?? PAGE_SIZE}
      <div class="group-head">
        <button
          class="ghost group-toggle"
          aria-expanded={open}
          disabled={searching}
          onclick={() => toggleGroup(group.id)}
        >
          <span>{group.label}</span>
          <span class="muted">
            {loading ? 'Checking access…' : `${enabledCount}/${group.sites.length} enabled`}
          </span>
        </button>
        <button
          class="ghost small"
          disabled={loading ||
            !accessReady ||
            grantWorking ||
            busy !== null ||
            enabledCount === group.sites.length}
          onclick={() =>
            enableCategory(
              group.id,
              group.sites.flatMap((s) => s.patterns),
            )}
        >
          {enabledCount === group.sites.length
            ? 'All enabled'
            : searching
              ? `Enable matches (${group.sites.length})`
              : `Enable all (${group.sites.length})`}
        </button>
      </div>
      {#if open}
        <ul class="site-list">
          {#each group.sites.slice(0, limit) as site (site.id)}
            <li>
              <label class="toggle">
                <input
                  type="checkbox"
                  checked={siteEnabled(site.patterns)}
                  disabled={loading || !accessReady || grantWorking || busy !== null}
                  onchange={(event) => {
                    const control = event.currentTarget;
                    const next = control.checked;
                    control.checked = siteEnabled(site.patterns);
                    void toggleSite(site.id, site.patterns, next, control);
                  }}
                />
                <span class="knob-track" aria-hidden="true"><span class="knob"></span></span>
                <span class="name">{site.label}</span>
              </label>
              <span class="muted patterns" title={site.patterns.join(' ')}>
                {site.connectorType === 'site'
                  ? 'Dedicated adapter'
                  : site.connectorType === 'book'
                    ? 'Book metadata + reader evidence'
                    : 'Best-effort detection'}
                · {site.patterns.map(displayHost).join(', ')}
              </span>
            </li>
          {/each}
        </ul>
        {#if group.sites.length > limit}
          <button class="ghost small" onclick={() => (groupLimits[group.id] = limit + PAGE_SIZE)}>
            Show more ({group.sites.length - limit} remaining)
          </button>
        {/if}
      {/if}
    {/each}
  {/if}
</section>

<SitePolicies />
<CustomVideoWizard />

<section class="card">
  <h2>Community connector repository</h2>
  <p class="muted">
    Remote feeds are disabled pending authenticated signing and validation. Previously cached feed
    definitions are no longer used and are removed on startup.
  </p>
</section>

<style>
p {
  margin: 0.4rem 0 0;
}

.site-onboarding {
  display: grid;
  gap: 0.4rem;
  text-align: start;
}
.site-onboarding p,
.site-onboarding ol {
  margin: 0;
}
.site-onboarding ol {
  padding-inline-start: 1.2rem;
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

.grant-action {
  max-width: 100%;
  overflow-wrap: anywhere;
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
  inset-inline-start: 2px;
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

:global([dir='rtl']) .toggle input:checked + .knob-track > .knob {
  transform: translateX(-12px);
}

.toggle input:focus-visible + .knob-track {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}

.toggle input:disabled + .knob-track {
  opacity: 0.55;
}

.controls {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  margin-top: 0.6rem;
}
/* Keep the keyboard focus ring inside the viewport when the finder scrolls into view. */
.controls input[type='search'] {
  scroll-margin-block: 0.5rem;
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

.group-toggle {
  display: flex;
  flex: 1;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  text-align: left;
  min-width: 0;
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

ul > li {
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

ul > .scope-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) fit-content(40%) auto;
}

.scope-pattern {
  min-width: 0;
  font-family: var(--mono);
  font-size: 0.75rem;
  overflow-wrap: anywhere;
}

.patterns {
  font-family: var(--mono);
  font-size: 0.75rem;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  margin-inline-start: auto;
  max-width: 18rem;
}

.custom-site-form {
  display: grid;
  gap: 0.35rem;
  margin-top: 0.7rem;
}

.custom-site-form label {
  font-weight: 600;
}

.custom-site-form p {
  margin: 0;
}

.custom-site-entry {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 0.5rem;
}

.custom-site-entry input {
  min-width: 0;
}

.request-scope {
  overflow-wrap: anywhere;
}
@media (forced-colors: active) {
  .toggle input {
    position: static;
    opacity: 1;
    width: auto;
    height: auto;
  }

  .knob-track {
    display: none;
  }

  .pills button.active-pill {
    border: 2px solid Highlight;
  }
}

@media (max-width: 680px) {
  ul > .scope-row {
    grid-template-columns: minmax(0, 1fr) auto;
  }

  .scope-row .scope-pattern {
    grid-column: 1 / -1;
  }
}

@media (max-width: 440px) {
  .group-toggle {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 0.15rem;
  }

  .group-toggle .muted {
    white-space: nowrap;
  }
}

@media (max-width: 340px) {
  li,
  .group-head {
    flex-wrap: wrap;
  }

  .patterns {
    max-width: 100%;
    white-space: normal;
  }
}
</style>
