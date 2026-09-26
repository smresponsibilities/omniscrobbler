<script lang="ts">
import { browser } from 'wxt/browser';
import { neodb } from '../../backends/neodb';

let { onsuccess } = $props<{ onsuccess?: () => void }>();

let instanceUrl = $state('https://neodb.social');
let code = $state('');
let status = $state('');
let loading = $state(false);
let showCodeInput = $state(false);

const TOKEN_KEY = 'backends:neodb';

async function registerApp(e: Event) {
  e.preventDefault();
  if (!instanceUrl) {
    status = 'Please enter an instance URL.';
    return;
  }
  loading = true;
  status = '';

  try {
    // First, get the authorization URL by relying on the user to open it manually
    // Actually, NeoDB uses OOB. So we need the user to authorize.
    // But we need the clientId first!
    const key = `backends:neodb:app:${instanceUrl}`;
    let cached = (await browser.storage.local.get(key))[key] as { clientId: string } | undefined;

    if (!cached) {
      const response = await fetch(`${instanceUrl}/api/v1/apps`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_name: 'Content Scrobbler',
          redirect_uris: 'urn:ietf:wg:oauth:2.0:oob',
          scopes: 'read write',
        }),
      });
      if (!response.ok) throw new Error(`Failed to register app: ${response.statusText}`);
      const body = await response.json();
      cached = { clientId: body.client_id };
      await browser.storage.local.set({
        [key]: { clientId: body.client_id, clientSecret: body.client_secret },
      });
    }

    const authorizeUrl = `${instanceUrl}/oauth/authorize?client_id=${cached.clientId}&response_type=code&redirect_uri=urn:ietf:wg:oauth:2.0:oob&scope=read+write`;

    // Open the URL in a new tab
    window.open(authorizeUrl, '_blank');

    showCodeInput = true;
    status = 'Please authorize the app in the opened tab, then paste the code here.';
  } catch (err) {
    status = err instanceof Error ? err.message : String(err);
  } finally {
    loading = false;
  }
}

async function connect(e: Event) {
  e.preventDefault();
  if (!code) {
    status = 'Please enter the authorization code.';
    return;
  }
  loading = true;
  status = '';

  try {
    // the neodb backend has exchangeCode which we can use or just implement here.
    // Wait, neodb is typed as Backend, so we can't easily access exchangeCode unless we cast.
    // Let's just exchange it here.
    const key = `backends:neodb:app:${instanceUrl}`;
    const app = (await browser.storage.local.get(key))[key] as {
      clientId: string;
      clientSecret: string;
    };

    const response = await fetch(`${instanceUrl}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        grant_type: 'authorization_code',
        client_id: app.clientId,
        client_secret: app.clientSecret,
        redirect_uri: 'urn:ietf:wg:oauth:2.0:oob',
        code,
      }),
    });

    if (!response.ok) throw new Error(`Failed to connect: ${response.statusText}`);

    const body = await response.json();
    await browser.storage.local.set({
      [TOKEN_KEY]: {
        instanceUrl,
        accessToken: body.access_token,
      },
    });

    status = 'Successfully connected!';
    if (onsuccess) onsuccess();
  } catch (err) {
    status = err instanceof Error ? err.message : String(err);
  } finally {
    loading = false;
  }
}
</script>

<div class="neodb-connect">
  <h3>Connect to NeoDB</h3>

  {#if !showCodeInput}
    <form onsubmit={registerApp}>
      <label>
        Instance URL
        <input type="url" bind:value={instanceUrl} required disabled={loading} />
      </label>

      <button type="submit" disabled={loading}>
        {loading ? 'Registering...' : 'Get Authorization Code'}
      </button>
    </form>
  {:else}
    <form onsubmit={connect}>
      <label>
        Authorization Code
        <input type="text" bind:value={code} required disabled={loading} />
      </label>

      <button type="submit" disabled={loading}>
        {loading ? 'Connecting...' : 'Connect'}
      </button>

      <button
        type="button"
        class="secondary"
        onclick={() => (showCodeInput = false)}
        disabled={loading}
      >
        Cancel
      </button>
    </form>
  {/if}

  {#if status}
    <p class="status">{status}</p>
  {/if}
</div>

<style>
.neodb-connect {
  border: 1px solid #ccc;
  padding: 1rem;
  border-radius: 4px;
  margin-bottom: 1rem;
}
form {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  max-width: 300px;
}
label {
  display: flex;
  flex-direction: column;
  font-size: 0.9rem;
}
.status {
  margin-top: 1rem;
  font-weight: bold;
}
button.secondary {
  background-color: #eee;
  color: #333;
}
</style>
