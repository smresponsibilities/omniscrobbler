<script lang="ts">
import { onMount, tick } from 'svelte';
import {
  CleanupRulesChangedError,
  deleteRule,
  moveRule,
  previewRules,
  saveRule,
  setRuleEnabled,
  reviewedUserRules,
  type RuleInput,
} from '../../core/rules-editor';
import { defaultRules, type CleanRule } from '../../core/resolver/clean';
import {
  blocklist,
  formatList,
  parseList,
  saveBlocklist as persistBlocklist,
  type Blocklist,
} from '../../core/blocklist';

let rules = $state<CleanRule[]>([]);
// Editor row: raw strings, so an invalid pattern can be shown inline instead of thrown.
let draft = $state<RuleInput>({ name: '', source: '', replacement: '' });
let draftError = $state<string | undefined>();
let sample = $state('Anime Z - Episode 12 [1080p] - Watch Online');
let saved = $state('');
let rulesReady = $state(false);
let rulesBusy = $state(false);
let rulesNeedReview = $state(false);
let ruleBasis: string | undefined;
let reviewControl = $state<HTMLButtonElement>();
let sampleInput = $state<HTMLInputElement>();
const replacesExisting = $derived(rules.some((rule) => rule.name === draft.name));

// Blocklist (CS-071): one entry per line, matched as a case-insensitive substring of the page
// title, or as a host / match pattern for the site.
let blockedTitles = $state('');
let blockedSites = $state('');
let blockedSaved = $state('');
let blockedError = $state('');
let blockedReady = $state(false);
let blockedSaving = $state(false);
let reviewedBlocklist: Blocklist | undefined;

function showBlocklist(list: Blocklist) {
  reviewedBlocklist = list;
  blockedTitles = formatList(list.titles);
  blockedSites = formatList(list.sites);
}

// The preview runs the same cleanTitle chain the resolver uses, draft included.
let preview = $state(previewRules('', [], { name: '', source: '' }));
$effect(() => {
  const text = sample;
  const chain = [...defaultRules, ...rules];
  const input = { ...draft };
  const userIndex = rules.findIndex((rule) => rule.name === input.name);
  const replaceAt = userIndex < 0 ? -1 : defaultRules.length + userIndex;
  const timer = setTimeout(() => (preview = previewRules(text, chain, input, replaceAt)), 150);
  return () => clearTimeout(timer);
});

async function refresh() {
  try {
    const reviewed = await reviewedUserRules();
    rules = reviewed.rules;
    ruleBasis = reviewed.basis;
    rulesReady = true;
  } catch {
    rulesReady = false;
    draftError = 'Could not load cleanup rules. Reload this page before editing.';
  }
}

async function ruleAction(
  opener: HTMLElement,
  action: (basis: string) => Promise<string | undefined>,
) {
  const basis = ruleBasis;
  if (!basis || !rulesReady || rulesBusy || rulesNeedReview) return;
  const returnFocus = document.activeElement === opener;
  rulesBusy = true;
  saved = '';
  draftError = undefined;
  try {
    const message = await action(basis);
    await refresh();
    if (rulesReady) saved = message ?? '';
  } catch (cause) {
    if (cause instanceof CleanupRulesChangedError) {
      rulesNeedReview = true;
      draftError =
        'Cleanup rules changed elsewhere. Nothing was saved. Review the saved list before trying again.';
    } else {
      draftError = 'Could not finish updating cleanup rules. Check the saved list before retrying.';
      await refresh();
    }
  } finally {
    rulesBusy = false;
  }
  if (returnFocus) {
    await tick();
    if (document.activeElement === document.body || document.activeElement === opener) {
      if (rulesNeedReview) reviewControl?.focus();
      else if (opener.isConnected && !opener.matches(':disabled')) opener.focus();
    }
  }
}

async function reviewSavedRules(event: MouseEvent) {
  if (!rulesNeedReview || rulesBusy) return;
  const opener = event.currentTarget as HTMLButtonElement;
  const returnFocus = document.activeElement === opener;
  rulesBusy = true;
  try {
    await refresh();
    if (rulesReady) {
      rulesNeedReview = false;
      draftError = undefined;
      saved = 'Loaded the saved rule order. Your draft was kept.';
    }
  } finally {
    rulesBusy = false;
  }
  await tick();
  if (returnFocus && document.activeElement === document.body)
    (rulesNeedReview ? reviewControl : sampleInput)?.focus();
}

async function add(opener: HTMLButtonElement) {
  const input = { ...draft };
  await ruleAction(opener, async (basis) => {
    const result = await saveRule(input, basis);
    if (result.error) {
      draftError = result.error;
      return;
    }
    draft = { name: '', source: '', replacement: '' };
    return `Saved “${input.name}”. It applies to the next scrobble, no reload needed.`;
  });
}

async function toggle(rule: CleanRule, opener: HTMLInputElement) {
  const name = rule.name;
  const enabled = !rule.enabled;
  await ruleAction(opener, async (basis) => {
    await setRuleEnabled(name, enabled, basis);
    return 'Updated cleanup rule.';
  });
}

async function remove(name: string, opener: HTMLButtonElement) {
  await ruleAction(opener, async (basis) => {
    await deleteRule(name, basis);
    return 'Deleted cleanup rule.';
  });
}

async function move(name: string, direction: number, opener: HTMLButtonElement) {
  await ruleAction(opener, async (basis) => {
    await moveRule(name, direction, basis);
    return 'Updated cleanup rule order.';
  });
}

async function loadBlocklist() {
  try {
    showBlocklist(await blocklist());
    blockedReady = true;
  } catch {
    blockedError = 'Could not load the blocklist. Reload this page before editing.';
  }
}

async function saveBlocklist() {
  if (!reviewedBlocklist || !blockedReady || blockedSaving) return;
  blockedSaving = true;
  blockedSaved = '';
  blockedError = '';
  try {
    const result = await persistBlocklist(reviewedBlocklist, {
      titles: parseList(blockedTitles),
      sites: parseList(blockedSites),
    });
    if (!result.saved) {
      blockedError =
        'Blocklist changed elsewhere. Nothing was saved. Copy any edits you want to keep, then reopen Preferences to review the saved lists.';
      return;
    }
    showBlocklist(result.list);
    blockedSaved = 'Saved. Blocked pages are never recorded, not even locally.';
  } catch {
    blockedError = 'Could not save the blocklist. Your changes have not been saved. Try again.';
  } finally {
    blockedSaving = false;
  }
}

import {
  DEFAULT_THRESHOLDS,
  getThresholds,
  validateThresholds,
  saveThresholds as persistThresholds,
  type ScrobbleThresholds,
} from '../../core/tracker';

// Scrobble thresholds (CS-075)
const asPercent = (fraction: number) => Number((fraction * 100).toFixed(8));
let videoPercent = $state<number | undefined>(asPercent(DEFAULT_THRESHOLDS.videoThreshold));
let minDuration = $state<number | undefined>(DEFAULT_THRESHOLDS.minDurationSeconds);
let readingPercent = $state<number | undefined>(asPercent(DEFAULT_THRESHOLDS.readingThreshold));
let readingDwell = $state<number | undefined>(DEFAULT_THRESHOLDS.readingDwellSeconds);
let thresholdBasis: ScrobbleThresholds | undefined;
let thresholdsReady = $state(false);
let thresholdsBusy = $state(false);
let thresholdsConflict = $state(false);
let thresholdsError = $state<string | undefined>();
let thresholdsSaved = $state('');

function showThresholds(latest: ScrobbleThresholds) {
  thresholdBasis = latest;
  videoPercent = asPercent(latest.videoThreshold);
  minDuration = latest.minDurationSeconds;
  readingPercent = asPercent(latest.readingThreshold);
  readingDwell = latest.readingDwellSeconds;
  thresholdsConflict = false;
  thresholdsReady = true;
}

async function loadThresholds() {
  if (thresholdsBusy) return;
  thresholdsBusy = true;
  thresholdsError = undefined;
  thresholdsSaved = '';
  try {
    showThresholds(await getThresholds());
  } catch {
    thresholdsError = 'Could not load saved thresholds. No changes were saved.';
  } finally {
    thresholdsBusy = false;
  }
}

async function saveThresholds() {
  const reviewed = thresholdBasis;
  if (!reviewed || thresholdsBusy) return;
  thresholdsSaved = '';
  const toFraction = (value: number | undefined, original: number) =>
    value === asPercent(original) ? original : Number(value) / 100;
  const draft = {
    videoThreshold: toFraction(videoPercent, reviewed.videoThreshold),
    minDurationSeconds: Number(minDuration),
    readingThreshold: toFraction(readingPercent, reviewed.readingThreshold),
    readingDwellSeconds: Number(readingDwell),
  };
  const validation = validateThresholds(draft);
  if (!validation.valid) {
    thresholdsError = validation.error ?? 'Invalid thresholds';
    return;
  }
  thresholdsError = undefined;
  thresholdsBusy = true;
  try {
    const result = await persistThresholds(reviewed, draft);
    if (result.status === 'conflict') {
      thresholdsConflict = true;
      thresholdsError =
        'Thresholds changed in another tab. Nothing saved. Reload saved thresholds to review them, or revise your draft.';
      return;
    }
    showThresholds(result.thresholds);
    thresholdsSaved = 'Saved. Thresholds apply to your next heartbeat without reload.';
  } catch {
    thresholdsError = 'Could not safely save thresholds. Your draft is still here.';
  } finally {
    thresholdsBusy = false;
  }
}

onMount(() => {
  void refresh();
  void loadBlocklist();
  void loadThresholds();
});
</script>

<details class="card settings-fold">
  <summary><h2>Cleanup rules</h2></summary>
  <p class="muted">
    A raw page title is cleaned before it is searched. Rules run top to bottom; your rules run after
    the built-in ones, so they can fix anything the defaults miss.
  </p>

  <label class="field sample">
    Try a title
    <input type="text" bind:this={sampleInput} bind:value={sample} />
  </label>
  <p class="preview">
    Result: <code>{preview.text}</code>
    {#if preview.error}<span class="error">{preview.error}</span>{/if}
  </p>

  <h3>Your rules</h3>
  {#if !rulesReady && !draftError}
    <p class="muted" role="status">Loading saved cleanup rules…</p>
  {:else if rulesReady && rules.length === 0}
    <p class="empty">No custom rules yet. Add one below when a title keeps coming out wrong.</p>
  {:else}
    <ul>
      {#each rules as rule, index (rule.name)}
        <li>
          <label class="toggle">
            <input
              type="checkbox"
              checked={rule.enabled}
              aria-label="Enable {rule.name}"
              disabled={!rulesReady || rulesBusy || rulesNeedReview}
              onchange={(event) => {
                event.currentTarget.checked = rule.enabled;
                void toggle(rule, event.currentTarget);
              }}
            />
            <span class="name">{rule.name}</span>
          </label>
          <code class="pattern">{String(rule.pattern)}</code>
          <span class="muted">→ {rule.replacement || '(nothing)'}</span>
          <span class="actions">
            <button
              class="ghost"
              title="Move up"
              aria-label="Move {rule.name} up"
              disabled={!rulesReady || rulesBusy || rulesNeedReview || index === 0}
              onclick={(event) => move(rule.name, -1, event.currentTarget)}
            >
              ↑
            </button>
            <button
              class="ghost"
              title="Move down"
              aria-label="Move {rule.name} down"
              disabled={!rulesReady || rulesBusy || rulesNeedReview || index === rules.length - 1}
              onclick={(event) => move(rule.name, 1, event.currentTarget)}
            >
              ↓
            </button>
            <button
              class="ghost"
              aria-label="Delete {rule.name}"
              disabled={!rulesReady || rulesBusy || rulesNeedReview}
              onclick={(event) => remove(rule.name, event.currentTarget)}
            >
              ✕
            </button>
          </span>
        </li>
      {/each}
    </ul>
  {/if}

  <h3>Add or replace a rule</h3>
  {#if replacesExisting}
    <p class="muted">Saving replaces the displayed rule with this name in its current position.</p>
  {/if}
  <div class="form">
    <label class="field">
      Name
      <input
        type="text"
        placeholder="My rule"
        bind:value={draft.name}
        disabled={!rulesReady || rulesBusy}
      />
    </label>
    <label class="field">
      Pattern (regular expression)
      <input
        type="text"
        placeholder="\\s*-\\s*now streaming$"
        bind:value={draft.source}
        disabled={!rulesReady || rulesBusy}
      />
    </label>
    <label class="field">
      Replace with
      <input
        type="text"
        placeholder="(usually empty)"
        bind:value={draft.replacement}
        disabled={!rulesReady || rulesBusy}
      />
    </label>
    <label class="field flags">
      Flags
      <input
        type="text"
        placeholder="i"
        bind:value={draft.flags}
        disabled={!rulesReady || rulesBusy}
      />
    </label>
  </div>
  {#if draftError}
    <p class="alert danger" role="alert">{draftError}</p>
  {/if}
  {#if rulesNeedReview}
    <button class="ghost" bind:this={reviewControl} disabled={rulesBusy} onclick={reviewSavedRules}
      >Review saved cleanup rules</button
    >
  {/if}
  <button
    class="primary"
    disabled={!rulesReady || rulesBusy || rulesNeedReview || !draft.name || !draft.source}
    onclick={(event) => add(event.currentTarget)}>Save rule</button
  >
  {#if saved}
    <p class="alert" role="status">{saved}</p>
  {/if}

  <details>
    <summary class="muted">{defaultRules.length} built-in rules</summary>
    <ul>
      {#each defaultRules as rule (rule.name)}
        <li>
          <span class="name">{rule.name}</span>
          <code class="pattern">{String(rule.pattern)}</code>
        </li>
      {/each}
    </ul>
  </details>
</details>

<details class="card settings-fold">
  <summary><h2>Blocked titles and sites</h2></summary>
  <p class="muted">
    Anything matching a line here is never scrobbled: no local history entry, no service call, no
    session opened. A title line matches any part of the page title; a site line is a hostname such
    as <code>twitch.tv</code> (subdomains included) or a pattern such as
    <code>*://*.youtube.com/*</code>. This controls what is recorded only; nothing is muted or
    skipped for you.
  </p>

  <div class="form">
    <label class="field">
      Titles (one per line)
      <textarea
        rows="4"
        placeholder="Trailer"
        bind:value={blockedTitles}
        disabled={!blockedReady || blockedSaving}></textarea>
    </label>
    <label class="field">
      Sites (one per line)
      <textarea
        rows="4"
        placeholder="twitch.tv"
        bind:value={blockedSites}
        disabled={!blockedReady || blockedSaving}></textarea>
    </label>
  </div>

  <button class="primary" disabled={!blockedReady || blockedSaving} onclick={saveBlocklist}>
    Save blocklist
  </button>
  {#if blockedError}
    <p class="error" role="alert">{blockedError}</p>
  {/if}
  {#if blockedSaved}
    <p class="alert" role="status">{blockedSaved}</p>
  {/if}
</details>

<details class="card settings-fold">
  <summary><h2>Scrobble thresholds</h2></summary>
  <p class="muted">
    A local Started entry appears when a player or reader is detected. These settings control when
    it is recorded as watched or read, including delivery to connected services. Navigating to the
    next chapter alone does not complete the previous one.
  </p>

  <div class="form">
    <label class="field">
      Video progress (%)
      <input
        type="number"
        min="0"
        max="100"
        step="any"
        bind:value={videoPercent}
        disabled={!thresholdsReady || thresholdsBusy}
      />
    </label>
    <label class="field">
      Minimum video duration (seconds)
      <input
        type="number"
        min="1"
        bind:value={minDuration}
        disabled={!thresholdsReady || thresholdsBusy}
      />
    </label>
    <label class="field">
      Reading scroll depth (%)
      <input
        type="number"
        min="0"
        max="100"
        step="any"
        bind:value={readingPercent}
        disabled={!thresholdsReady || thresholdsBusy}
      />
    </label>
    <label class="field">
      Reading dwell time (seconds)
      <input
        type="number"
        min="1"
        bind:value={readingDwell}
        disabled={!thresholdsReady || thresholdsBusy}
      />
    </label>
  </div>

  {#if thresholdsError}
    <p class="error" role="alert">{thresholdsError}</p>
  {/if}
  <button class="primary" disabled={!thresholdsReady || thresholdsBusy} onclick={saveThresholds}
    >Save thresholds</button
  >
  {#if (thresholdsConflict || !thresholdsReady) && thresholdsError}
    <button class="ghost" disabled={thresholdsBusy} onclick={loadThresholds}
      >Reload saved thresholds</button
    >
  {/if}
  {#if thresholdsSaved}
    <p class="alert" role="status">{thresholdsSaved}</p>
  {/if}
</details>

<style>
.settings-fold {
  margin-top: 0;
}
.settings-fold > summary h2 {
  display: inline;
}
@media (max-width: 480px) {
  .form {
    grid-template-columns: minmax(0, 1fr);
  }
  li {
    flex-wrap: wrap;
  }
}

p {
  margin: 0.4rem 0;
}

h3 {
  margin: 1rem 0 0.4rem;
  font-size: 0.8rem;
}

.sample {
  margin-top: 0.6rem;
}

.preview {
  font-size: 0.85rem;
}

.form {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 0.5rem;
  margin-bottom: 0.6rem;
}

.form .flags {
  max-width: 6rem;
}

ul {
  list-style: none;
  padding: 0;
  margin: 0;
  display: flex;
  flex-direction: column;
}

li {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.3rem 0;
  border-top: 1px solid var(--border);
  overflow-wrap: anywhere;
}

.toggle {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  cursor: pointer;
}

.toggle input {
  accent-color: var(--accent);
  cursor: inherit;
}

.name {
  font-weight: 550;
  min-width: 7rem;
}

.pattern {
  font-size: 0.75rem;
}

.actions {
  margin-left: auto;
  display: flex;
  gap: 0.1rem;
}

.error,
.alert.danger {
  color: var(--danger);
}

details {
  margin-top: 1rem;
}

summary {
  cursor: pointer;
}
</style>
