<script lang="ts">
import { onMount } from 'svelte';
import { registry } from '../../backends';
import {
  loadSitePolicies,
  removeSitePolicy,
  saveSitePolicy,
  siteOrigin,
  type SitePolicy,
} from '../../core/site-policy';
let rows = $state<SitePolicy[]>([]);
let url = $state('');
let mode = $state<'inherit' | 'local' | 'selected'>('inherit');
let selected = $state<string[]>([]);
let video = $state<number | undefined>();
let reading = $state<number | undefined>();
let dwell = $state<number | undefined>();
let busy = $state(true);
let message = $state('');
let error = $state('');
onMount(async () => {
  try {
    rows = await loadSitePolicies();
  } catch {
    error = 'Unable to load site policies.';
  } finally {
    busy = false;
  }
});
function edit(rule: SitePolicy) {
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
async function save(event: SubmitEvent) {
  event.preventDefault();
  const origin = siteOrigin(url.trim());
  if (!origin || (mode === 'selected' && !selected.length)) {
    error = 'Enter an HTTP(S) URL and choose at least one destination, or local-only.';
    return;
  }
  busy = true;
  error = '';
  message = '';
  try {
    await saveSitePolicy({
      origin,
      destinations: mode === 'inherit' ? undefined : mode === 'local' ? [] : [...selected],
      thresholds: {
        ...(video === undefined ? {} : { videoThreshold: video / 100 }),
        ...(reading === undefined ? {} : { readingThreshold: reading / 100 }),
        ...(dwell === undefined ? {} : { readingDwellSeconds: dwell }),
      },
    });
    rows = await loadSitePolicies();
    message =
      'Saved for future capture and unresolved delivery decisions. Existing jobs are unchanged.';
  } catch {
    error = 'Unable to save site policy. Check the values.';
  } finally {
    busy = false;
  }
}
async function remove(origin: string) {
  busy = true;
  error = '';
  try {
    await removeSitePolicy(origin);
    rows = await loadSitePolicies();
    message = 'Site now inherits global settings.';
  } catch {
    error = 'Unable to remove policy.';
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
        bind:value={video}
      /></label
    >
    <label class="field"
      >Stricter reading completion % (optional) <input
        type="number"
        min="0"
        max="100"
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
    <button class="primary" type="submit" disabled={busy}>Save site policy</button>
  </form>
  {#if error}<p role="alert">{error}</p>{/if}
  {#if message}<p role="status">{message}</p>{/if}
  {#each rows as rule (rule.origin)}
    <div class="stack">
      <p>
        {rule.origin} · {rule.destinations === undefined
          ? 'Inherited'
          : rule.destinations.join(', ') || 'Local only'}
      </p>
      <div class="split">
        <button disabled={busy} onclick={() => edit(rule)}>Edit policy</button><button
          disabled={busy}
          onclick={() => remove(rule.origin)}>Remove policy</button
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
