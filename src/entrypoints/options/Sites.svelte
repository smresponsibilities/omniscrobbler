<script lang="ts">
import { onMount, tick } from 'svelte';
import SitePolicies from './SitePolicies.svelte';
import CustomVideoWizard from './CustomVideoWizard.svelte';
import { browser } from 'wxt/browser';
import { get, onLocalChange } from '../../core/storage';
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
import { filterSiteCatalog, groupSiteCatalog, type SiteCategoryId } from '../../core/site-catalog';
import { formatRelativeTime } from '../../ui/format';
import Glyph from '../../ui/Glyph.svelte';
import SiteArt from '../../ui/SiteArt.svelte';
import { glyphFor } from '../../ui/glyphs';
import { siteHost, webArtwork } from '../../ui/site-art';
import {
  categoryProgress,
  describeTrackedSite,
  siteHealth,
  supportLabel,
} from '../../ui/site-shelf';

const allGroups = groupSiteCatalog();
const catalogSize = allGroups.reduce((n, g) => n + g.sites.length, 0);

/** What the middle pane shows: the tracked sites, lost access, the catalog overview or one category. */
type SiteView = 'tracking' | 'access' | 'all' | SiteCategoryId;

let sites = $state<GrantedSite[]>([]);
let registered = $state<string[]>([]);
let needsRepair = $state<string[]>([]);
let recovery = $state<string[]>([]);
let loading = $state(true);
/** Favicons load for tracked sites only, and only after the user opts in (CS-116). */
let web = $state(false);
let accessReady = $state(false);
let accessVersion = 0;
let accessError = $state('');
let busy = $state<string | null>(null);
let searchQuery = $state('');
let catalogFilter = $state<HTMLInputElement>();
let manageTrackedButton = $state<HTMLButtonElement>();
let recoveryButton = $state<HTMLButtonElement>();
let websiteAddress = $state<HTMLInputElement>();
let disposed = false;
let view = $state<SiteView>('tracking');
let selected = $state<string | null>(null);
let managing = $state(false);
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

const searching = $derived(searchQuery.trim().length > 0);
const categories = $derived(categoryProgress(allGroups, siteEnabled));
const currentCategory = $derived(categories.find((category) => category.id === view));
const visibleGroups = $derived(
  searching
    ? filterSiteCatalog(allGroups, searchQuery, 'all')
    : currentCategory
      ? filterSiteCatalog(allGroups, '', currentCategory.id)
      : [],
);
const listHeading = $derived(
  searching
    ? 'Matching sites'
    : view === 'tracking'
      ? 'Sites you track'
      : view === 'access'
        ? 'Needs access'
        : view === 'all'
          ? 'Site catalog'
          : (currentCategory?.label ?? 'Sites you track'),
);
const selectedSite = $derived(sites.find((site) => site.pattern === selected) ?? sites[0]);
const locked = $derived(!accessReady || busy !== null || grantWorking);

function findSupportedSite() {
  catalogFilter?.focus({ preventScroll: true });
  catalogFilter?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
}

function showView(next: SiteView) {
  view = next;
  searchQuery = '';
  groupLimits = {};
}

/** The rules and wizard panels stay on the page (browser journeys open them there); jump to one. */
async function openTool(id: string) {
  await tick();
  const panel = document.getElementById(id)?.querySelector('details');
  if (!panel) return;
  panel.open = true;
  panel.scrollIntoView({ block: 'start' });
  panel.querySelector('summary')?.focus();
}

function healthText(site: GrantedSite): string {
  const health = siteHealth(site.lastActivity);
  if (health === 'quiet' || site.lastActivity === undefined) return 'No recorded activity yet';
  const when = formatRelativeTime(site.lastActivity);
  return health === 'active' ? `Last recorded activity ${when}` : `Quiet since ${when}`;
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
    if (view === 'access' && missing.length === 0) view = 'tracking';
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
  const loadArtwork = () =>
    void get('settings')
      .then((settings) => (web = webArtwork(settings)))
      .catch(() => {});
  loadArtwork();
  const unsubscribeSettings = onLocalChange(loadArtwork, (key) => key === 'settings');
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
    unsubscribeSettings();
    browser.permissions.onRemoved.removeListener(onRemoved);
  };
});
</script>

{#snippet catalogRows(group: (typeof visibleGroups)[number])}
  {@const limit = groupLimits[group.id] ?? PAGE_SIZE}
  <ul class="site-list">
    {#each group.sites.slice(0, limit) as site (site.id)}
      <li>
        <label class="toggle">
          <input
            type="checkbox"
            checked={siteEnabled(site.patterns)}
            disabled={loading || locked}
            onchange={(event) => {
              const control = event.currentTarget;
              const next = control.checked;
              control.checked = siteEnabled(site.patterns);
              void toggleSite(site.id, site.patterns, next, control);
            }}
          />
          <span class="knob-track" aria-hidden="true"><span class="knob"></span></span>
          <SiteArt host={siteHost(site.patterns[0])} glyph={glyphFor(site.category)} size={22} />
          <span class="name">{site.label}</span>
        </label>
        <span class="support" title={site.patterns.join(' ')}>
          {supportLabel(site.connectorType)}
        </span>
      </li>
    {/each}
  </ul>
  {#if group.sites.length > limit}
    <button class="ghost small" onclick={() => (groupLimits[group.id] = limit + PAGE_SIZE)}>
      Show more ({group.sites.length - limit} remaining)
    </button>
  {/if}
{/snippet}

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

<div class="room">
  <div class="panes">
    <nav class="card views" aria-label="Site views">
      <!-- Always rendered, so the tab keeps a "Tracked sites" heading whatever the list shows. -->
      <h3 class="eyebrow">Tracked sites</h3>
      <div class="view-row">
        <button
          class="view"
          aria-current={view === 'tracking' && !searching ? 'true' : undefined}
          onclick={() => showView('tracking')}><Glyph name="radar" size={16} />Tracking</button
        >
        <span class="count mono" aria-hidden="true">{loading ? '…' : sites.length}</span>
      </div>
      {#if recovery.length > 0}
        <div class="view-row warn">
          <button
            class="view"
            aria-current={view === 'access' && !searching ? 'true' : undefined}
            onclick={() => showView('access')}><Glyph name="key" size={16} />Needs access</button
          >
          <span class="count mono" aria-hidden="true">{recovery.length}</span>
        </div>
      {/if}

      <h3 class="eyebrow">Catalog</h3>
      <div class="view-row">
        <button
          class="view"
          aria-current={view === 'all' && !searching ? 'true' : undefined}
          onclick={() => showView('all')}><Glyph name="grid" size={16} />All</button
        >
        <span class="count mono" aria-hidden="true">{catalogSize}</span>
      </div>
      {#each categories as category (category.id)}
        <div class="view-row">
          <button
            class="view"
            aria-current={view === category.id && !searching ? 'true' : undefined}
            onclick={() => showView(category.id)}
            ><Glyph name={glyphFor(category.id)} size={16} />{category.label}</button
          >
          <span class="count mono" aria-hidden="true">
            {loading ? '…' : `${category.enabled}/${category.total}`}
          </span>
          <span class="bar" aria-hidden="true">
            <span style="width: {(category.enabled / category.total) * 100}%"></span>
          </span>
        </div>
      {/each}

      <h3 class="eyebrow">Tools</h3>
      <div class="view-row">
        <button class="view" onclick={() => openTool('site-rules')}
          ><Glyph name="sliders" size={16} />Site rules &amp; routing</button
        >
      </div>
      <div class="view-row">
        <button class="view" onclick={() => openTool('connector-wizard')}
          ><Glyph name="wand" size={16} />Connector wizard</button
        >
      </div>
      <p
        class="view off"
        title="Remote connector feeds are disabled pending authenticated signing and validation."
      >
        <span class="off-label"><Glyph name="feed" size={16} />Community feeds</span>
        <span class="mono">off</span>
      </p>
    </nav>

    <section class="card list" id="preloaded-site-lists" aria-labelledby="sites-list-heading">
      <div class="list-head">
        <h2 id="sites-list-heading">{listHeading}</h2>
        <input
          type="search"
          placeholder="Filter preloaded sites…"
          aria-label="Filter preloaded sites"
          bind:this={catalogFilter}
          bind:value={searchQuery}
          oninput={() => (groupLimits = {})}
        />
      </div>

      {#if searching}
        <p class="muted">Searching all {catalogSize} catalog sites.</p>
        {#if visibleGroups.length === 0}
          <p class="empty">No preloaded sites match that filter.</p>
        {:else}
          {#each visibleGroups as group (group.id)}
            <div class="group-head">
              <h3>{group.label}</h3>
              <button
                class="ghost small"
                disabled={loading ||
                  locked ||
                  group.sites.every((site) => siteEnabled(site.patterns))}
                onclick={() =>
                  enableCategory(
                    group.id,
                    group.sites.flatMap((s) => s.patterns),
                  )}
              >
                Enable matches ({group.sites.length})
              </button>
            </div>
            {@render catalogRows(group)}
          {/each}
        {/if}
      {:else if view === 'tracking'}
        {#if accessReady && needsRepair.length > 0}
          <p class="alert" role="status">
            {needsRepair.length === 1
              ? 'One enabled site is'
              : `${needsRepair.length} enabled sites are`}
            missing a browser registration or using an outdated one. Repair tracking without granting
            new access.
          </p>
          <button class="ghost" disabled={locked} onclick={repairTracking}>Repair tracking</button>
        {/if}
        {#if recovery.length > 0}
          <p class="alert" role="status">
            {recovery.length} previously enabled origin(s) lost browser permission. Use Restore access
            to enable tracking again. Forget dismisses only the reminder; it does not change browser permissions.
            <button
              class="ghost small"
              bind:this={recoveryButton}
              onclick={() => showView('access')}>Review lost access</button
            >
          </p>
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
          <div class="split">
            <span class="muted">Select a site to see its details.</span>
            <button
              class="ghost small"
              aria-expanded={managing}
              bind:this={manageTrackedButton}
              onclick={() => {
                managing = !managing;
                trackedLimit = PAGE_SIZE;
              }}
            >
              {managing ? 'Done managing' : 'Manage tracked sites'} ({sites.length})
            </button>
          </div>
          <ul class="tracked">
            {#each sites.slice(0, trackedLimit) as site (site.pattern)}
              {@const info = describeTrackedSite(site.pattern)}
              <li>
                <button
                  class="ghost row"
                  aria-current={selectedSite?.pattern === site.pattern ? 'true' : undefined}
                  onclick={() => (selected = site.pattern)}
                >
                  <SiteArt host={siteHost(site.pattern)} glyph={info.glyph} {web} size={30} />
                  <span class="row-copy">
                    <span class="name">{info.label}</span>
                    <span class="scope-pattern muted">{site.pattern}</span>
                  </span>
                  <span class="dot {siteHealth(site.lastActivity)}" aria-hidden="true"></span>
                  <span class="sr-only">{healthText(site)}</span>
                </button>
                {#if managing}
                  <button
                    class="danger small"
                    disabled={locked}
                    aria-label={`Revoke ${site.pattern}`}
                    onclick={(event) => revoke(site.pattern, event.currentTarget)}>Revoke</button
                  >
                {/if}
              </li>
            {/each}
          </ul>
          {#if sites.length > trackedLimit}
            <button class="ghost" onclick={() => (trackedLimit += PAGE_SIZE)}>
              Show more tracked sites ({sites.length - trackedLimit} remaining)
            </button>
          {/if}
        {/if}
      {:else if view === 'access'}
        <p class="muted">
          These origins were tracked before but the browser no longer grants access. Restore access
          to resume tracking. Forget dismisses only the reminder; it does not change browser
          permissions.
        </p>
        <ul class="tracked">
          {#each recovery.slice(0, PAGE_SIZE) as origin (origin)}
            <li class="scope-row">
              <span class="scope-pattern" title={origin}>{origin}</span>
              <button
                disabled={locked}
                aria-label={`Restore access for ${origin}`}
                onclick={(event) => restoreAccess(origin, event.currentTarget)}
              >
                Restore access
              </button>
              <button
                class="ghost"
                disabled={locked}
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
      {:else if view === 'all'}
        <p class="muted">
          {catalogSize} preloaded sites in {categories.length} categories. Access does not guarantee that
          every player or reader works.
        </p>
        <ul class="overview">
          {#each categories as category (category.id)}
            {@const group = allGroups.find((item) => item.id === category.id)}
            <li>
              <span class="name">{category.label}</span>
              <span class="muted mono"
                >{loading ? '…' : `${category.enabled}/${category.total}`}</span
              >
              <button
                class="ghost small"
                disabled={loading || locked || category.enabled === category.total}
                onclick={() =>
                  group &&
                  enableCategory(
                    group.id,
                    group.sites.flatMap((s) => s.patterns),
                  )}
              >
                {category.enabled === category.total
                  ? 'All enabled'
                  : `Enable all (${category.total})`}
              </button>
            </li>
          {/each}
        </ul>
      {:else if currentCategory}
        {@const group = visibleGroups[0]}
        <div class="group-head">
          <span class="muted">
            {loading
              ? 'Checking access…'
              : `${currentCategory.enabled}/${currentCategory.total} enabled`}
          </span>
          <button
            class="ghost small"
            disabled={loading || locked || currentCategory.enabled === currentCategory.total}
            onclick={() =>
              group &&
              enableCategory(
                group.id,
                group.sites.flatMap((s) => s.patterns),
              )}
          >
            {currentCategory.enabled === currentCategory.total
              ? 'All enabled'
              : `Enable all (${currentCategory.total})`}
          </button>
        </div>
        {#if group}{@render catalogRows(group)}{/if}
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

    <aside class="card detail" aria-label="Site details">
      {#if selectedSite}
        {@const info = describeTrackedSite(selectedSite.pattern)}
        <div class="hero">
          <SiteArt host={siteHost(selectedSite.pattern)} glyph={info.glyph} {web} size={52} />
          <h3>{info.label}</h3>
          <p class="scope-pattern muted">{selectedSite.pattern}</p>
          <p class="status">
            <span class="dot {siteHealth(selectedSite.lastActivity)}" aria-hidden="true"></span>
            {healthText(selectedSite)}
          </p>
        </div>
        <dl class="facts">
          <div>
            <dt>Support</dt>
            <dd>{info.support}</dd>
          </div>
          <div>
            <dt>Category</dt>
            <dd>{info.category}</dd>
          </div>
        </dl>
        <div class="detail-actions">
          <button onclick={() => openTool('site-rules')}>Site rules</button>
          <button
            class="ghost danger-text"
            disabled={locked}
            onclick={(event) => revoke(selectedSite.pattern, event.currentTarget)}
            >Stop tracking</button
          >
        </div>
      {:else}
        <p class="muted detail-empty">
          {loading ? 'Loading…' : 'Track a site and its details appear here.'}
        </p>
      {/if}
    </aside>
  </div>
</div>

<div id="site-rules"><SitePolicies /></div>
<div id="connector-wizard"><CustomVideoWizard /></div>

<style>
p {
  margin: 0.4rem 0 0;
}

h3 {
  margin: 0;
  font-size: 0.9rem;
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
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

.scope-pattern {
  min-width: 0;
  font-family: var(--mono);
  font-size: 0.72rem;
  overflow-wrap: anywhere;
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

/* ---------- three panes, folding by the width this tab actually gets ---------- */

.room {
  container-type: inline-size;
}

.panes {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 1rem;
  align-items: start;
}

/* One column: the site list and its finder come first, so a first-run visitor sees the
   catalog search without scrolling past the view menu. */
.list {
  order: -1;
}

@container (min-width: 40rem) {
  .panes {
    grid-template-columns: 14rem minmax(0, 1fr);
  }

  .list {
    order: 0;
  }

  .detail {
    grid-column: 2;
  }

  .views {
    grid-template-columns: minmax(0, 1fr);
    position: sticky;
    top: 1.25rem;
  }
}

@container (min-width: 60rem) {
  .panes {
    grid-template-columns: 14rem minmax(0, 1fr) 17rem;
  }

  .detail {
    grid-column: auto;
    position: sticky;
    top: 1.25rem;
  }
}

/* ---------- views pane ---------- */

.views {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(9.5rem, 1fr));
  gap: 0.15rem 0.5rem;
  padding: 0.6rem;
}

.eyebrow {
  grid-column: 1 / -1;
  margin: 0.7rem 0.5rem 0.3rem;
  font-family: var(--mono);
  font-size: 0.68rem;
  font-weight: 600;
  letter-spacing: 0.09em;
  text-transform: uppercase;
  color: var(--muted);
}

.eyebrow:first-child {
  margin-top: 0.2rem;
}

.view-row {
  position: relative;
}

.view {
  display: flex;
  align-items: center;
  gap: 0.55rem;
  width: 100%;
  text-align: start;
  border-color: transparent;
  background: transparent;
  color: var(--muted);
  font-size: 0.82rem;
  padding: 0.4rem 3.4rem 0.4rem 0.55rem;
  border-radius: var(--radius-sm);
}

.view:hover:not(:disabled) {
  color: var(--text);
}

.view[aria-current='true'] {
  background: var(--surface-2);
  color: var(--text);
  box-shadow: var(--specular);
}

.view-row .count {
  position: absolute;
  top: 0.45rem;
  inset-inline-end: 0.55rem;
  font-size: 0.72rem;
  color: var(--muted);
  pointer-events: none;
}

.view-row.warn .view,
.view-row.warn .count {
  color: var(--warn);
}

.bar {
  display: block;
  height: 2px;
  margin: 0 0.55rem 0.25rem;
  border-radius: 2px;
  background: var(--surface-2);
  overflow: hidden;
}

.bar > span {
  display: block;
  height: 100%;
  background: var(--ok);
}

p.view {
  margin: 0;
  display: flex;
  justify-content: space-between;
  padding-inline-end: 0.55rem;
}

/* ---------- list pane ---------- */

.list {
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
  min-width: 0;
}

.list-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.8rem;
  flex-wrap: wrap;
}

.list-head input {
  /* Keep the focus ring inside the viewport when "Find a supported site" scrolls to it. */
  scroll-margin-block: 0.5rem;
  width: auto;
  flex: 0 1 16rem;
  min-width: 10rem;
}

ul {
  list-style: none;
  padding: 0;
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 0.2rem;
}

/* Only the site lists are rows; the first-run steps stay an ordinary numbered list. */
ul > li {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  min-width: 0;
}

.tracked li {
  gap: 0.35rem;
}

.row {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 0.7rem;
  text-align: start;
  color: var(--text);
  padding: 0.45rem 0.55rem;
  border-radius: var(--radius-sm);
}

.row[aria-current='true'] {
  background: var(--surface-2);
  border-color: var(--border);
}

.row-copy {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.dot {
  flex: none;
  width: 0.45rem;
  height: 0.45rem;
  border-radius: 50%;
  background: var(--muted);
}

.dot.active {
  background: var(--ok);
  box-shadow: 0 0 8px var(--ok);
}

.dot.stale {
  background: var(--warn);
}

.group-head,
.overview li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  padding-bottom: 0.25rem;
  border-bottom: 1px solid var(--border);
}

.group-head {
  margin-top: 0.4rem;
}

.overview li .name {
  flex: 1;
}

.overview li {
  padding: 0.35rem 0;
}

.small {
  font-size: 0.75rem;
  padding: 0.15rem 0.45rem;
}

.name {
  font-weight: 550;
}

.off-label {
  display: inline-flex;
  align-items: center;
  gap: 0.55rem;
}

.support {
  margin-inline-start: auto;
  font-size: 0.75rem;
  color: var(--muted);
  white-space: nowrap;
}

.custom-site-form {
  display: grid;
  gap: 0.35rem;
  margin-top: 0.4rem;
  padding-top: 0.7rem;
  border-top: 1px solid var(--border);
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

/* ---------- detail pane ---------- */

.detail {
  display: flex;
  flex-direction: column;
  gap: 0.8rem;
}

.hero {
  padding: 1rem;
  border-radius: var(--radius);
  background:
    radial-gradient(
      14rem 9rem at 20% 25%,
      color-mix(in srgb, var(--accent) 30%, transparent),
      transparent 72%
    ),
    var(--surface-2);
  border: 1px solid var(--border);
}

.hero h3 {
  margin-top: 0.8rem;
  font-size: 1.15rem;
}

.hero p {
  margin-top: 0.15rem;
  overflow-wrap: anywhere;
}

.status {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  font-size: 0.82rem;
  margin-top: 0.6rem !important;
}

.facts {
  margin: 0;
}

.facts div {
  display: flex;
  justify-content: space-between;
  gap: 0.6rem;
  padding: 0.5rem 0;
  border-top: 1px solid var(--border);
  font-size: 0.82rem;
}

.facts dt {
  color: var(--muted);
}

.facts dd {
  margin: 0;
  text-align: end;
}

.detail-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
}

.danger-text {
  color: var(--danger);
}

.detail-empty {
  text-align: center;
  padding: 1.5rem 0.5rem;
}

/* ---------- accessible switch: the input stays in the tab order and drives a visual track ---------- */

.toggle {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  cursor: pointer;
  min-width: 0;
}

.toggle input {
  position: absolute;
  opacity: 0;
  width: 1px;
  height: 1px;
  accent-color: var(--accent);
  cursor: inherit;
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

  .view[aria-current='true'],
  .row[aria-current='true'] {
    border: 2px solid Highlight;
  }

  .dot,
  .bar {
    border: 1px solid CanvasText;
  }

  .bar > span {
    background: Highlight;
  }
}

@media (max-width: 340px) {
  ul > li,
  .group-head {
    flex-wrap: wrap;
  }

  .support {
    white-space: normal;
  }
}
</style>
