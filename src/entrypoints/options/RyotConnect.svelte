<script lang="ts">
import { browser } from 'wxt/browser';
import { requestDataConsent } from '../../core/data-consent';
import { ryotOrigin, saveRyotConfig } from '../../backends/ryot';

let { onsuccess } = $props<{ onsuccess?: () => void }>();
let url = $state('');
let token = $state('');
let allowLocalNetwork = $state(false);
let status = $state('');
let busy = $state(false);

async function allowHost() {
  try {
    const origin = ryotOrigin(url, allowLocalNetwork);
    status = (await browser.permissions.request({ origins: [origin] }))
      ? 'Instance access allowed.'
      : 'Instance access not allowed.';
  } catch {
    status = 'Enter a valid Ryot instance URL.';
  }
}

async function save(event: Event) {
  event.preventDefault();
  busy = true;
  status = '';
  try {
    if (!(await requestDataConsent('tracker'))) throw new Error('Data transmission not allowed.');
    await saveRyotConfig(url, token, allowLocalNetwork);
    token = '';
    onsuccess?.();
  } catch {
    status = 'Connection not saved. Check the instance URL, host permission and user token.';
  } finally {
    busy = false;
  }
}
</script>

<form onsubmit={save}>
  <p class="muted">Ryot v10.5.5 native API. Use a user token, not the server admin or Pro key.</p>
  <label>
    Ryot instance URL
    <input
      type="url"
      bind:value={url}
      placeholder="https://ryot.example.org"
      required
      disabled={busy}
    />
  </label>
  <label>
    <input type="checkbox" bind:checked={allowLocalNetwork} disabled={busy} />
    Allow local-network endpoint (HTTP can expose credentials and media data)
  </label>
  <button type="button" onclick={allowHost} disabled={busy}>Allow instance access</button>
  <label>
    User authentication token
    <input type="password" bind:value={token} required disabled={busy} />
  </label>
  <button class="primary" type="submit" disabled={busy}>
    {busy ? 'Connecting…' : 'Save Ryot connection'}
  </button>
  {#if status}<p class="alert" role="status">{status}</p>{/if}
</form>

<style>
form {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  max-width: 26rem;
  margin-top: 0.5rem;
}
label {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
}
</style>
