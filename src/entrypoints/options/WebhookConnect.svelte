<script lang="ts">
import { consentFetch, requestDataConsent } from '../../core/data-consent';
import { browser } from 'wxt/browser';
import { fetchWithTimeout } from '../../core/net';
import { saveWebhookConfig, webhookHeaders, type WebhookConfig } from '../../backends/webhook';
import { onMount } from 'svelte';
import {
  buildWebhookTestPayload,
  describeHttpStatus,
  formatHeadersJson,
  validateWebhookDraft,
} from '../../backends/webhook-form';

let { onsuccess } = $props<{ onsuccess?: () => void }>();

const CONFIG_KEY = 'backends:webhook';

let url = $state('');
let allowLocalNetwork = $state(false);
let headersJson = $state('');
let status = $state('');
let testStatus = $state('');
let testOk = $state(false);
let loading = $state(false);
let testing = $state(false);

onMount(() => {
  void browser.storage.local
    .get(CONFIG_KEY)
    .then((stored) => {
      const cfg = stored[CONFIG_KEY] as WebhookConfig | undefined;
      if (cfg?.url) {
        url = cfg.url;
        allowLocalNetwork = cfg.allowLocalNetwork === true;
        headersJson = formatHeadersJson(cfg.headers);
      }
    })
    .catch(() => {});
});

async function save(e: Event) {
  e.preventDefault();
  if (loading || testing) return;
  const trimmed = url.trim();
  if (!trimmed) {
    status = 'Please enter a webhook URL.';
    return;
  }
  loading = true;
  status = '';
  try {
    const draft = validateWebhookDraft(trimmed, headersJson, allowLocalNetwork);
    if (!(await requestDataConsent('webhook'))) throw new Error('Data transmission not allowed.');
    await saveWebhookConfig({
      url: draft.endpoint.href,
      allowLocalNetwork: draft.allowLocalNetwork,
      ...(Object.keys(draft.headers).length > 0 ? { headers: draft.headers } : {}),
    });
    status = 'Saved webhook.';
    if (onsuccess) onsuccess();
  } catch (err) {
    status = err instanceof Error ? err.message : String(err);
  } finally {
    loading = false;
  }
}

/**
 * One explicit POST to the user-entered URL, triggered only by this click. It never touches
 * the queue and never retries; the result line is the exact status or the network error.
 */
async function testWebhook() {
  if (loading || testing) return;
  const trimmed = url.trim();
  if (!trimmed) {
    testStatus = 'Enter a webhook URL first.';
    return;
  }
  testOk = false;
  testing = true;
  testStatus = '';
  try {
    const draft = validateWebhookDraft(trimmed, headersJson, allowLocalNetwork);
    if (!(await requestDataConsent('webhook'))) throw new Error('Data transmission not allowed.');
    const response = await fetchWithTimeout(consentFetch('webhook'), draft.endpoint, {
      method: 'POST',
      headers: webhookHeaders(draft.headers, crypto.randomUUID()),
      body: buildWebhookTestPayload(),
    });
    testOk = response.ok;
    testStatus = describeHttpStatus(response.status);
  } catch (err) {
    testStatus = err instanceof Error ? err.message : String(err);
  } finally {
    testing = false;
  }
}
</script>

<div class="connect-form">
  <form onsubmit={save}>
    <label class="field">
      Webhook URL
      <input
        type="url"
        bind:value={url}
        placeholder="http://127.0.0.1:8124/hook"
        required
        disabled={loading || testing}
      />
    </label>
    <label>
      <input type="checkbox" bind:checked={allowLocalNetwork} disabled={loading || testing} />
      Allow local-network endpoint (HTTP can expose credentials and media data)
    </label>
    <label class="field">
      Optional headers (JSON)
      <input
        type="text"
        bind:value={headersJson}
        placeholder={'{"Authorization": "Bearer ..."}'}
        disabled={loading || testing}
      />
    </label>
    <div class="actions">
      <button class="primary" type="submit" disabled={loading || testing}>
        {loading ? 'Saving…' : 'Save Webhook'}
      </button>
      <button class="ghost" type="button" disabled={loading || testing} onclick={testWebhook}>
        {testing ? 'Testing…' : 'Test webhook'}
      </button>
    </div>
  </form>
  {#if status}
    <p class="alert" role="status">{status}</p>
  {/if}
  {#if testStatus}
    <p class="alert" role="status" aria-live="polite">
      {testOk ? '✓' : ''}
      {testStatus}
    </p>
  {/if}
</div>

<style>
.connect-form {
  margin-top: 0.6rem;
  padding-top: 0.6rem;
  border-top: 1px solid var(--border);
}
form {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  max-width: 24rem;
}
.actions {
  display: flex;
  gap: 0.5rem;
}
</style>
