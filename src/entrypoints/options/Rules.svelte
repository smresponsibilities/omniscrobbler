<script lang="ts">
import { onMount } from 'svelte';
import {
  deleteRule,
  effectiveRules,
  moveRule,
  parseRule,
  saveRule,
  type RuleInput,
} from '../../core/rules-editor';
import type { CleanRule } from '../../core/resolver/clean';

let rules = $state<CleanRule[]>([]);
// Editor row: raw strings, so an invalid pattern can be shown inline instead of thrown.
let draft = $state<RuleInput>({ name: '', source: '', replacement: '' });
let draftError = $state<string | undefined>();
let sample = $state('Anime Z - Episode 12 [1080p] - Watch Online');
let previewError = $state<string | undefined>();

async function refresh() {
  rules = await effectiveRules();
  preview();
}

function preview() {
  previewError = undefined;
  try {
    // Compile the draft against the current chain so the user sees exactly what will run.
    const parsed = parseRule(draft);
    if (parsed.error) throw new Error(parsed.error);
    const chain = [...rules];
    if (parsed.rule) chain.push(parsed.rule);
    let result: string = sample;
    for (const rule of chain) result = result.replace(rule.pattern, rule.replacement);
    return result.replace(/\s{2,}/g, ' ').trim();
  } catch (error) {
    previewError = error instanceof Error ? error.message : String(error);
    return sample;
  }
}

async function add() {
  const result = await saveRule(draft);
  if (result.error) {
    draftError = result.error; // invalid regexes cannot be saved
    return;
  }
  draftError = undefined;
  draft = { name: '', source: '', replacement: '' };
  await refresh();
}

onMount(refresh);
</script>

<section>
  <h2>Cleanup rules</h2>

  <input placeholder="Sample title" bind:value={sample} oninput={preview} />
  <p class="preview">
    → <code>{preview()}</code>
    {#if previewError}<span class="error">{previewError}</span>{/if}
  </p>

  <ul>
    {#each rules as rule, index (rule.name)}
      <li>
        <code>{String(rule.pattern)}</code> → “{rule.replacement || '∅'}”
        {#if !rule.enabled}<span class="meta">(disabled)</span>{/if}
        <button
          title="Move up"
          disabled={index === 0}
          onclick={() => moveRule(rule.name, -1).then(refresh)}>↑</button
        >
        <button onclick={() => deleteRule(rule.name).then(refresh)}>Delete</button>
      </li>
    {/each}
  </ul>

  <h3>Add rule</h3>
  <input placeholder="Name" bind:value={draft.name} />
  <input placeholder="Regex, e.g. \s*-\s*now streaming$" bind:value={draft.source} />
  <input placeholder="Replacement (usually empty)" bind:value={draft.replacement} />
  {#if draftError}<p class="error">{draftError}</p>{/if}
  <button disabled={!draft.name || !draft.source} onclick={add}>Save rule</button>
</section>

<style>
section {
  margin-top: 1.5rem;
}
h2,
h3 {
  font-size: 0.85rem;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: #666;
}
input {
  display: block;
  width: 100%;
  margin-bottom: 0.35rem;
  padding: 0.3rem;
}
.preview {
  margin: 0 0 0.75rem;
}
code {
  background: #f4f4f4;
  padding: 0 0.25rem;
}
ul {
  list-style: none;
  padding: 0;
}
li {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.2rem 0;
  overflow-wrap: anywhere;
}
.meta,
.error {
  color: #b00;
  font-size: 0.8rem;
}
</style>
