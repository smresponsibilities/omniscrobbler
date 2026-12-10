<script lang="ts">
import { hasDataConsent, onDataConsentChange, requestDataConsent } from '../../core/data-consent';
import { onMount } from 'svelte';
import { endpointBase } from '../../core/net';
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
let transmissionAllowed = $state(false);
let ready = $state(false);
let saving = $state(false);
let failure = $state('');

async function load() {
  try {
    const llm = await loadLlmSettings();
    if (llm) {
      enabled = llm.enabled;
      baseUrl = llm.baseUrl || baseUrl;
      model = llm.model;
      apiKey = llm.apiKey;
      allowLocalNetwork = llm.allowLocalNetwork === true;
    }
    ready = true;
  } catch {
    failure = 'Unable to load AI settings. Reload before editing.';
  }
}

async function save() {
  if (!ready || saving) return;
  saving = true;
  status = '';
  failure = '';
  try {
    const config = {
      enabled,
      baseUrl: endpointBase(baseUrl, { allowLocalNetwork }),
      model: model.trim(),
      apiKey,
      allowLocalNetwork,
    };
    if (config.enabled && !config.model) {
      failure = 'Enter a model before enabling the tie-breaker.';
      return;
    }
    if (config.enabled && !(await requestDataConsent('llm'))) {
      failure = 'Data transmission remains paused.';
      return;
    }
    transmissionAllowed = await hasDataConsent('llm');
    await saveLlmSettings(config);
    status = enabled
      ? 'Saved. Low-confidence titles will ask the model to rank its candidates.'
      : 'Saved. Off.';
  } catch {
    failure = 'Unable to save AI settings. Check the endpoint and permissions, then retry.';
  } finally {
    saving = false;
  }
}

onMount(() => {
  void load();
  const refreshConsent = async () => {
    transmissionAllowed = await hasDataConsent('llm').catch(() => false);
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
    <input type="checkbox" bind:checked={enabled} disabled={!ready || saving} />
    <span>Ask a model to rank ambiguous titles</span>
  </label>

  <label class="field">
    <span>Endpoint (OpenAI-compatible)</span>
    <input
      type="url"
      value={baseUrl}
      placeholder="https://openrouter.ai/api/v1"
      disabled={!ready || saving}
      oninput={(event) => {
        baseUrl = event.currentTarget.value;
        apiKey = '';
        status = '';
      }}
    />
  </label>

  <label class="row">
    <input type="checkbox" bind:checked={allowLocalNetwork} disabled={!ready || saving} />
    <span>Allow loopback or local-network endpoint (HTTP can expose credentials and titles)</span>
  </label>
  <label class="field">
    <span>Model</span>
    <input
      type="text"
      bind:value={model}
      placeholder="stealth/ox-alpha"
      disabled={!ready || saving}
    />
  </label>

  <label class="field">
    <span>API key</span>
    <input
      type="password"
      bind:value={apiKey}
      placeholder="sk-…"
      autocomplete="off"
      disabled={!ready || saving}
    />
    <span class="muted"
      >Changing the endpoint clears the draft key. Enter a key for the new endpoint.</span
    >
    <span class="muted">
      Stored in this browser's local storage and sent only to the endpoint above. Nothing else
      leaves the extension: no page URL, no history, just the cleaned title and the candidate list.
    </span>
  </label>

  {#if enabled && !transmissionAllowed}
    <p class="alert">Data transmission paused. Save to request permission again.</p>
  {/if}
  <div class="actions">
    <button class="primary" disabled={!ready || saving} onclick={save}>Save</button>
    {#if failure}<span role="alert">{failure}</span>{/if}
    {#if status}<span class="muted" role="status">{status}</span>{/if}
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
