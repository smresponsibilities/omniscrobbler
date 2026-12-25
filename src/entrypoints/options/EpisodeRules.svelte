<script lang="ts">
import { onMount, tick } from 'svelte';
import {
  loadUnitRules,
  removeUnitRule,
  saveUnitRule,
  unitRuleKey,
  UNIT_DESTINATIONS,
  type UnitDestination,
  type UnitRule,
} from '../../core/unit-rules';

let rules = $state<UnitRule[]>([]);
let hostname = $state('');
let destination = $state<UnitDestination | ''>('');
let providerId = $state('');
let title = $state('');
let kind = $state<'anime' | 'show'>('anime');
let first = $state<number | undefined>(1);
let last = $state<number | undefined>(12);
let targetFirst = $state<number | undefined>(1);
let sourceSeason = $state<number | undefined>();
let targetSeason = $state<number | undefined>(1);
let busy = $state(true);
let ready = $state(false);
let error = $state('');
let notice = $state('');
let section: HTMLDetailsElement | undefined = $state();
let expanded = $state(false);

onMount(async () => {
  if (new URLSearchParams(location.search).get('open') === 'episode-numbering') {
    expanded = true;
    await tick();
    section?.scrollIntoView({ block: 'start' });
    section?.querySelector('summary')?.focus({ preventScroll: true });
  }
  try {
    rules = await loadUnitRules();
    ready = true;
  } catch {
    error = 'Unable to read episode rules.';
  } finally {
    busy = false;
  }
});

async function save(event: SubmitEvent) {
  event.preventDefault();
  if (busy || !ready || first === undefined || last === undefined || targetFirst === undefined)
    return;
  busy = true;
  error = '';
  notice = '';
  try {
    await saveUnitRule({
      hostname: hostname.trim().toLowerCase(),
      ...(destination ? { destination, providerId: providerId.trim() } : {}),
      title: title.trim(),
      kind,
      first,
      last,
      targetFirst,
      sourceSeason,
      targetSeason: kind === 'show' ? targetSeason : undefined,
      createdAt: Date.now(),
    });
    rules = await loadUnitRules();
    notice = 'Rule saved for future completed captures.';
  } catch (cause) {
    error = cause instanceof Error ? cause.message : 'Unable to save rule.';
  } finally {
    busy = false;
  }
}

async function remove(rule: UnitRule) {
  if (busy || !ready) return;
  busy = true;
  error = '';
  notice = '';
  try {
    await removeUnitRule(unitRuleKey(rule));
    rules = await loadUnitRules();
    notice = 'Rule removed. Previous history is unchanged.';
  } catch {
    error = 'Unable to remove rule.';
  } finally {
    busy = false;
  }
}
</script>

<details class="card" bind:this={section} bind:open={expanded}>
  <summary>Episode numbering rules</summary>
  <p class="muted">
    Convert a known absolute or split-season episode range into destination numbering. Use the exact
    raw captured title and hostname. Blank source season matches only captures without a season.
    Rules never guess identities, rewrite old history or bypass destination matching. For an episode
    like 6.5, enter that same number in both source fields; no rounding is done.
  </p>
  <form onsubmit={save}>
    <fieldset disabled={busy || !ready}>
      <label
        >Source hostname <input bind:value={hostname} required placeholder="example.com" /></label
      >
      <label
        >Mapping scope <select bind:value={destination}
          ><option value="">All destinations (changes local numbering)</option
          >{#each UNIT_DESTINATIONS as id (id)}<option value={id}>{id} only</option>{/each}</select
        ></label
      >
      {#if destination}<label
          >Exact provider series/anime ID <input
            bind:value={providerId}
            required
            inputmode="numeric"
            maxlength="15"
          /></label
        >{/if}
      <p class="muted">
        Destination-only rules freeze the mapped episode when queued and leave local history
        untouched. Use the confirmed provider ID. Conflicts pause queueing until corrected. Global
        and destination rules cannot overlap.
      </p>
      <label>Exact raw title <input bind:value={title} maxlength="500" required /></label>
      <label>
        Media type
        <select bind:value={kind}>
          <option value="anime">Anime</option>
          <option value="show">Series</option>
        </select>
      </label>
      <label
        >Source season (optional) <input type="number" min="0" bind:value={sourceSeason} /></label
      >
      {#if kind === 'show'}
        <label
          >Destination season <input
            type="number"
            min="0"
            bind:value={targetSeason}
            required
          /></label
        >
      {/if}
      <label
        >First source episode <input
          type="number"
          min="0"
          step="any"
          bind:value={first}
          required
        /></label
      >
      <label
        >Last source episode <input
          type="number"
          min="0"
          step="any"
          bind:value={last}
          required
        /></label
      >
      <label
        >First destination episode <input
          type="number"
          min="1"
          bind:value={targetFirst}
          required
        /></label
      >
      {#if first !== undefined && last !== undefined && targetFirst !== undefined && last >= first}
        <p>
          Preview: {first === last ? first : first + '–' + last} →
          {first === last ? targetFirst : targetFirst + '–' + (targetFirst + (last - first))}
        </p>
      {/if}
      <button class="primary" type="submit" disabled={busy}>Save episode rule</button>
    </fieldset>
  </form>
  {#if error}<p role="alert">{error}</p>{/if}
  {#if notice}<p role="status">{notice}</p>{/if}
  {#each rules as rule (unitRuleKey(rule))}
    <p>
      {rule.destination
        ? rule.destination + ' #' + rule.providerId + ' · '
        : 'All destinations · '}{rule.hostname} · {rule.title} · {rule.first}–{rule.last} → {rule.targetFirst}–{rule.targetFirst +
        rule.last -
        rule.first}
      {#if rule.kind === 'show'}
        · Season {rule.targetSeason}{/if}
      <button class="ghost" disabled={busy || !ready} onclick={() => remove(rule)}
        >Remove rule</button
      >
    </p>
  {/each}
</details>

<style>
fieldset {
  border: 0;
  padding: 0;
  margin: 0;
  min-width: 0;
  display: grid;
  gap: 0.5rem;
}
label {
  display: grid;
  gap: 0.25rem;
}
p {
  overflow-wrap: anywhere;
}
</style>
