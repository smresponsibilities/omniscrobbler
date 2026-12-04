<script lang="ts">
import { hasDataConsent, onDataConsentChange, requestDataConsent } from '../../core/data-consent';
import { onMount } from 'svelte';
import { loadLlmSettings, saveLlmSettings } from '../../core/resolver/llm';

/**
 * Settings for the optional tie-breaker (CS-043). Nothing here is required to scrobble: the
 * extension resolves titles through the connected services' own search, and this only helps when
 * a search returns several plausible candidates and none of them is a clear winner.
 */
let enabled = $state(false);
let baseUrl = $state('https://openrouter.ai/api/v1');
let model = $state('');
let apiKey = $state('');
let allowLocalNetwork = $state(false);
let status = $state('');
let transmissionAllowed = $state(true);

async function load() {
  try {
    const llm = await loadLlmSettings();
    if (!llm) return;
    enabled = llm.enabled;
    baseUrl = llm.baseUrl || baseUrl;
    model = llm.model;
    apiKey = llm.apiKey;
    allowLocalNetwork = llm.allowLocalNetwork === true;
  } catch (error) {
    status = error instanceof Error ? error.message : 'Unable to load AI settings.';
  }
}

async function save() {
  if (enabled && !(await requestDataConsent('llm'))) {
    status = 'Data transmission remains paused.';
    return;
  }
  transmissionAllowed = await hasDataConsent('llm');
  try {
    await saveLlmSettings({
      enabled,
      baseUrl: baseUrl.trim(),
      model: model.trim(),
      apiKey,
      allowLocalNetwork,
    });
    status = enabled
      ? 'Saved. Low-confidence titles will ask the model to rank its candidates.'
      : 'Saved. Off.';
  } catch (error) {
    status = error instanceof Error ? error.message : 'Unable to save AI settings.';
  }
}

onMount(() => {
  void load();
  const refreshConsent = async () => {
    transmissionAllowed = await hasDataConsent('llm');
  };
  void refreshConsent();
  return onDataConsentChange(() => void refreshConsent());
});
</script>

<section class="card">
  <h2>AI tie-breaker</h2>
  <p class="alert">
    Off by default, and never on the path a scrobble takes. This only ever ranks titles that a
    connected service's own search already returned; it cannot invent an entry, and its pick still
    waits for you to confirm it.
  </p>

  <label class="row">
    <input type="checkbox" bind:checked={enabled} />
    <span>Ask a model to rank ambiguous titles</span>
  </label>

  <label class="field">
    <span>Endpoint (OpenAI-compatible)</span>
    <input type="url" bind:value={baseUrl} placeholder="https://openrouter.ai/api/v1" />
  </label>

  <label class="row">
    <input type="checkbox" bind:checked={allowLocalNetwork} />
    <span>Allow loopback or local-network endpoint (HTTP can expose credentials and titles)</span>
  </label>
  <label class="field">
    <span>Model</span>
    <input type="text" bind:value={model} placeholder="stealth/ox-alpha" />
  </label>

  <label class="field">
    <span>API key</span>
    <input type="password" bind:value={apiKey} placeholder="sk-…" />
    <span class="muted">
      Stored in this browser's local storage and sent only to the endpoint above. Nothing else
      leaves the extension: no page URL, no history, just the cleaned title and the candidate list.
    </span>
  </label>

  {#if enabled && !transmissionAllowed}
    <p class="alert">Data transmission paused. Save to request permission again.</p>
  {/if}
  <div class="actions">
    <button class="primary" onclick={save}>Save</button>
    {#if status}<span class="muted">{status}</span>{/if}
  </div>
</section>

<style>
p {
  margin: 0.4rem 0;
}

.row {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  margin: 0.6rem 0;
}

.row input {
  width: auto;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  margin: 0.6rem 0;
}
</style>
