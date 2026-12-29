<script lang="ts">
import { onMount } from 'svelte';
import { browser } from 'wxt/browser';
import type { ResolvedMedia, ScrobbleEvent } from '../../types';
import { onLocalChange } from '../../core/storage';
import { SITE_POLICY_KEY } from '../../core/site-policy';
import { UNIT_RULES_KEY } from '../../core/unit-rules';
import { previewEpisodeReview, type EpisodeDeliveryReview } from '../../core/unit-review';

let {
  entry,
  selected,
  onBasis,
}: {
  entry: ScrobbleEvent;
  selected?: ResolvedMedia;
  onBasis?: (value: string | undefined) => void;
} = $props();

const observed = $derived(entry.capturedUnit ?? entry.state);
const labels: Record<string, string> = {
  trakt: 'Trakt',
  simkl: 'Simkl',
  anilist: 'AniList',
  mal: 'MyAnimeList',
  webhook: 'Webhook',
};
let preview = $state<EpisodeDeliveryReview>();
let status = $state<'loading' | 'ready' | 'unavailable'>('loading');
let version = 0;

async function refresh() {
  const current = ++version;
  preview = undefined;
  status = 'loading';
  onBasis?.(undefined);
  try {
    const result = await previewEpisodeReview(entry.id, selected);
    if (current !== version) return;
    preview = result;
    status = result ? 'ready' : 'unavailable';
    onBasis?.(result?.ready ? result.basis : undefined);
  } catch {
    if (current === version) status = 'unavailable';
  }
}

onMount(() => {
  const changed = () => void refresh();
  const remove = onLocalChange(
    changed,
    (key) =>
      ['history', 'settings', 'trackedSiteIntent', UNIT_RULES_KEY, SITE_POLICY_KEY].includes(key) ||
      key.startsWith('backends:'),
  );
  browser.permissions?.onRemoved?.addListener(changed);
  browser.permissions?.onAdded?.addListener(changed);
  changed();
  return () => {
    version++;
    remove();
    browser.permissions?.onRemoved?.removeListener(changed);
    browser.permissions?.onAdded?.removeListener(changed);
  };
});
</script>

<section class="episode-preview" aria-label="Episode delivery preview">
  <h3>Episode delivery preview</h3>
  <p>
    Observed:
    {#if observed.season !== undefined}
      season {observed.season},
    {/if}
    episode {observed.episode ?? 'unknown'}. Opening this preview does not queue or send anything.
  </p>
  {#if status === 'loading'}
    <p role="status">Checking current episode rules and permissions…</p>
  {:else if status === 'unavailable'}
    <p role="status">This occurrence changed or its delivery preview is unavailable.</p>
  {:else if preview}
    {@const result = preview}
    {#if result.rows.length}
      <ul>
        {#each result.rows as row (row.destination)}
          <li>
            <strong>{labels[row.destination] ?? row.destination}</strong>
            {#if row.providerId !== undefined}<span> · Series ID {row.providerId}</span>{/if}
            {#if row.episode !== undefined}
              <span>
                · {row.season === undefined ? '' : `Season ${row.season}, `}
                episode {row.episode}{row.mapped ? ' (mapped)' : ''}
              </span>
            {/if}
            {#if row.reason}
              <p class="muted">
                {row.reason}
                {#if row.ruleProviderId}The rule points to series ID {row.ruleProviderId}.{/if}
              </p>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
    <p role="status">
      {result.ready
        ? 'Ready for your explicit confirmation.'
        : `Nothing will queue. ${result.reasons.filter((reason) => !result.rows.some((row) => reason.startsWith(row.destination + ':'))).join(' ')}`}
    </p>
  {/if}
</section>

<style>
.episode-preview {
  padding: 0.55rem 0.75rem;
  margin: 0.35rem 0;
  border: 1px solid var(--border);
  border-radius: 8px;
  overflow-wrap: anywhere;
}
h3,
p {
  margin: 0.25rem 0;
}
h3 {
  font-size: 0.95em;
}
ul {
  margin: 0.45rem 0;
  padding-left: 1rem;
}
</style>
