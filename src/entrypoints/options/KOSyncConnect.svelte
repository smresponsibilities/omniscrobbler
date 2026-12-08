<script lang="ts">
import { endpointBase, fetchWithTimeout } from '../../core/net';
import { consentFetch, requestDataConsent } from '../../core/data-consent';
import {
  saveKOSyncConfig,
  DEFAULT_KOSYNC_URL,
  KOSYNC_CONFIG_KEY,
  parseDocumentMappings,
  type KOSyncConfig,
} from '../../backends/kosync';
import { onMount } from 'svelte';
import { get } from '../../core/storage';

let { onsuccess } = $props<{ onsuccess?: () => void }>();

let url = $state(DEFAULT_KOSYNC_URL);
let allowLocalNetwork = $state(false);
let username = $state('');
let userkey = $state('');
let status = $state('');
let loading = $state(false);
let mappingsJson = $state('{}');

onMount(() => {
  void get(KOSYNC_CONFIG_KEY).then((stored) => {
    const cfg = stored as KOSyncConfig | undefined;
    if (!cfg) return;
    url = cfg.url;
    allowLocalNetwork = cfg.allowLocalNetwork === true;
    username = cfg.username;
    mappingsJson = JSON.stringify(cfg.documentMappings ?? {}, null, 2);
  });
});

async function connect(e: Event) {
  e.preventDefault();
  if (!url.trim() || !username.trim() || !userkey.trim()) {
    status = 'Please enter Server URL, Username, and Userkey.';
    return;
  }
  loading = true;
  status = '';

  try {
    if (!(await requestDataConsent('tracker'))) throw new Error('Data transmission not allowed.');
    if (!/^[a-f0-9]{32}$/i.test(userkey.trim()))
      throw new Error('Enter the MD5 authentication key.');
    const documentMappings = parseDocumentMappings(mappingsJson);
    const cleanUrl = endpointBase(url, { allowLocalNetwork });
    const res = await fetchWithTimeout(consentFetch('tracker'), `${cleanUrl}/users/auth`, {
      method: 'GET',
      headers: {
        Accept: 'application/vnd.koreader.v1+json',
        'x-auth-user': username.trim(),
        'x-auth-key': userkey.trim(),
      },
    });

    if (!res.ok) throw new Error(`KOSync authentication failed: HTTP ${res.status}`);

    await saveKOSyncConfig({
      url: cleanUrl,
      allowLocalNetwork,
      username: username.trim(),
      userkey: userkey.trim(),
      documentMappings,
    });

    username = '';
    userkey = '';
    status = 'Successfully connected!';
    if (onsuccess) onsuccess();
  } catch (err) {
    status = err instanceof Error ? err.message : String(err);
  } finally {
    loading = false;
  }
}
</script>

<div class="connect-form">
  <form onsubmit={connect}>
    <label>
      Server URL
      <input type="text" bind:value={url} placeholder={DEFAULT_KOSYNC_URL} disabled={loading} />
    </label>
    <label>
      <input type="checkbox" bind:checked={allowLocalNetwork} disabled={loading} />
      Allow local-network endpoint (HTTP can expose credentials and media data)
    </label>
    <label>
      Username
      <input
        type="text"
        bind:value={username}
        placeholder="KOReader sync username"
        disabled={loading}
      />
    </label>
    <label>
      Userkey (32-character MD5 hex)
      <input type="password" bind:value={userkey} placeholder="Userkey" disabled={loading} />
    </label>
    <label>
      Document mappings (JSON)
      <textarea bind:value={mappingsJson} rows="5" disabled={loading}></textarea>
    </label>
    <p class="muted">
      Map the source URL to the actual KOReader document digest and its native chapter or volume
      positions and whole-document fractions (0–1). Older mappings without percentages are not
      sent until updated. Example:
      <code
        >{'{"https://example.com/book":{"digest":"0123456789abcdef0123456789abcdef","positions":{"chapter:1":"56"},"percentages":{"chapter:1":0.12}}}'}</code
      >
    </p>
    <button type="submit" class="primary" disabled={loading}>
      {loading ? 'Connecting…' : 'Save Credentials'}
    </button>
  </form>
  {#if status}
    <p class="status" class:error={status.includes('error') || status.includes('Invalid')}>
      {status}
    </p>
  {/if}
</div>

<style>
.connect-form {
  margin-top: 0.5rem;
  padding: 0.8rem;
  background: var(--bg-surface, #f9f9f9);
  border-radius: 4px;
}
form {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}
label {
  display: flex;
  flex-direction: column;
  font-size: 0.85rem;
  gap: 0.25rem;
}
input {
  padding: 0.4rem;
  border: 1px solid var(--border-color, #ccc);
  border-radius: 4px;
}
.status {
  margin-top: 0.5rem;
  font-size: 0.85rem;
}
.status.error {
  color: var(--color-danger, #d32f2f);
}
</style>
