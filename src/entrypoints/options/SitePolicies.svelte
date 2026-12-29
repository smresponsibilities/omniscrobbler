<script lang="ts">
import { onMount } from 'svelte';
import { registry } from '../../backends';
import {
  loadSitePolicies,
  removeSitePolicy,
  saveSitePolicy,
  SitePolicyConflictError,
  siteOrigin,
  type SitePolicy,
} from '../../core/site-policy';
let rows = $state<SitePolicy[]>([]);
let editing = $state.raw<SitePolicy>();
let url = $state('');
let mode = $state<'inherit' | 'local' | 'selected'>('inherit');
let selected = $state<string[]>([]);
let video = $state<number | undefined>();
let reading = $state<number | undefined>();
let dwell = $state<number | undefined>();
let busy = $state(false);
let ready = $state(false);
let message = $state('');
let error = $state('');

async function refresh(): Promise<boolean> {
  try {
    rows = await loadSitePolicies();
    ready = true;
    return true;
  } catch {
    ready = false;
    return false;
  }
}

async function load() {
  if (busy) return;
  busy = true;
  error = '';
  try {
    if (!(await refresh())) error = 'Unable to load site policies. No changes were made.';
  } finally {
    busy = false;
  }
}
onMount(() => {
  void load();
});

function resetForm() {
  editing = undefined;
  url = '';
  mode = 'inherit';
  selected = [];
  video = reading = dwell = undefined;
}

function edit(rule: SitePolicy) {
  editing = $state.snapshot(rule);
  error = '';
  message = '';
  url = rule.origin;
  mode =
    rule.destinations === undefined ? 'inherit' : rule.destinations.length ? 'selected' : 'local';
  selected = [...(rule.destinations ?? [])];
  video =
    rule.thresholds?.videoThreshold === undefined
      ? undefined
      : rule.thresholds.videoThreshold * 100;
  reading =
    rule.thresholds?.readingThreshold === undefined
      ? undefined
      : rule.thresholds.readingThreshold * 100;
  dwell = rule.thresholds?.readingDwellSeconds;
}

async function handleWriteError(cause: unknown) {
  error = cause instanceof Error ? cause.message : 'The site policy could not be updated.';
  if (cause instanceof SitePolicyConflictError) {
    error += ' Review the saved policy before trying again.';
    await refresh();
  }
}

async function save(event: SubmitEvent) {
  event.preventDefault();
  if (busy || !ready) return;
  const reviewed = editing;
  const origin = siteOrigin(url.trim());
  if (
    !origin ||
    (reviewed && origin !== reviewed.origin) ||
    (mode === 'selected' && !selected.length)
  ) {
    error = 'Enter an HTTP(S) URL and choose at least one destination, or local-only.';
    return;
  }
  busy = true;
  error = '';
  message = '';
  try {
    await saveSitePolicy(
      {
        origin,
        destinations: mode === 'inherit' ? undefined : mode === 'local' ? [] : [...selected],
        thresholds: {
          ...(video === undefined ? {} : { videoThreshold: video / 100 }),
          ...(reading === undefined ? {} : { readingThreshold: reading / 100 }),
          ...(dwell === undefined ? {} : { readingDwellSeconds: dwell }),
          ...(reviewed?.thresholds?.minDurationSeconds === undefined
            ? {}
            : { minDurationSeconds: reviewed.thresholds.minDurationSeconds }),
        },
      },
      reviewed,
    );
    resetForm();
    const loaded = await refresh();
    message =
      'Saved for future capture and unresolved delivery decisions. Existing jobs are unchanged.';
    if (!loaded) error = 'Could not refresh the saved policies.';
  } catch (cause) {
    await handleWriteError(cause);
  } finally {
    busy = false;
  }
}
async function remove(rule: SitePolicy) {
  if (busy || !ready) return;
  busy = true;
  error = '';
  message = '';
  try {
    await removeSitePolicy($state.snapshot(rule));
    if (editing?.origin === rule.origin) resetForm();
    const loaded = await refresh();
    message = 'Site now inherits global settings.';
    if (!loaded) error = 'Could not refresh the saved policies.';
  } catch (cause) {
    await handleWriteError(cause);
  } finally {
    busy = false;
  }
}
</script>

<details class="card">
  <summary>Site-specific tracking and routing</summary>
  <p class="muted">
    Exact origin (including port). Policies never grant access, lower global completion safeguards,
    connect accounts or change existing queued jobs. Local-only restricts automatic provider lookup
    and delivery. Explicit history migration is separate.
  </p>
  <form class="stack" onsubmit={save}>
    <label class="field"
      >Site URL <input
        type="url"
        bind:value={url}
        required
        readonly={editing !== undefined}
        placeholder="https://example.com"
      /></label
    >
    <label class="field"
      >Automatic destinations <select bind:value={mode}
        ><option value="inherit">Inherit global settings</option><option value="local"
          >Local only</option
        ><option value="selected">Selected destinations only</option></select
      ></label
    >
    {#if mode === 'selected'}
      {#each registry.filter((item) => item.id !== 'kitsu') as item (item.id)}
        <label><input type="checkbox" value={item.id} bind:group={selected} /> {item.id}</label>
      {/each}
    {/if}
    <label class="field"
      >Stricter video completion % (optional) <input
        type="number"
        min="0"
        max="100"
        step="any"
        bind:value={video}
      /></label
    >
    <label class="field"
      >Stricter reading completion % (optional) <input
        type="number"
        min="0"
        max="100"
        step="any"
        bind:value={reading}
      /></label
    >
    <label class="field"
      >Stricter reading dwell seconds (optional) <input
        type="number"
        min="1"
        max="86400"
        bind:value={dwell}
      /></label
    >
    <button class="primary" type="submit" disabled={busy || !ready}>Save site policy</button>
    {#if editing}
      <button class="ghost" type="button" disabled={busy} onclick={resetForm}
        >Cancel policy edit</button
      >
    {/if}
  </form>
  {#if error}<p role="alert">{error}</p>{/if}
  {#if !ready && error}
    <button type="button" disabled={busy} onclick={load}>Reload site policies</button>
  {/if}
  {#if message}<p role="status">{message}</p>{/if}
  {#each rows as rule (rule.origin)}
    <div class="stack">
      <p>
        {rule.origin} · {rule.destinations === undefined
          ? 'Inherited'
          : rule.destinations.join(', ') || 'Local only'}
      </p>
      <div class="split">
        <button disabled={busy || !ready} onclick={() => edit(rule)}>Edit policy</button><button
          disabled={busy || !ready}
          onclick={() => remove(rule)}>Remove policy</button
        >
      </div>
    </div>
  {/each}
</details>

<style>
p {
  overflow-wrap: anywhere;
}
</style>
