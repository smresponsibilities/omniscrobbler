<script lang="ts">
import { endpointBase, fetchJsonWithTimeout } from '../../core/net';
import { consentFetch, requestDataConsent, requireDataConsent } from '../../core/data-consent';
import { browser } from 'wxt/browser';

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
    if (!(await requestDataConsent('tracker'))) throw new Error('Data transmission not allowed.');
    instanceUrl = endpointBase(instanceUrl);
    // Client credentials first: NeoDB's OOB flow needs a registered client before it can
    // show the user a code. Cache per instance, since ids are instance-local.
    const key = `backends:neodb:app:${instanceUrl}`;
    let cached = (await browser.storage.local.get(key))[key] as { clientId: string } | undefined;

    if (!cached) {
      const { response, body: payload } = await fetchJsonWithTimeout(
        consentFetch('tracker'),
        `${instanceUrl}/api/v1/apps`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            client_name: 'OmniScrobbler',
            redirect_uris: 'urn:ietf:wg:oauth:2.0:oob',
            scopes: 'read write',
          }),
        },
      );
      if (!response.ok) throw new Error(`Failed to register app: ${response.statusText}`);
      const body = payload as { client_id: string; client_secret: string };
      cached = { clientId: body.client_id };
      await browser.storage.local.set({
        [key]: { clientId: body.client_id, clientSecret: body.client_secret },
      });
    }

    const authorizeUrl = `${instanceUrl}/oauth/authorize?client_id=${cached.clientId}&response_type=code&redirect_uri=urn:ietf:wg:oauth:2.0:oob&scope=read+write`;

    // Open the URL in a new tab
    await requireDataConsent('tracker');
    window.open(authorizeUrl, '_blank', 'noopener,noreferrer');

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
    if (!(await requestDataConsent('tracker'))) throw new Error('Data transmission not allowed.');
    instanceUrl = endpointBase(instanceUrl);
    // The backend interface has no code-exchange step, so the OOB exchange happens here
    // with the client registered a moment ago.
    const key = `backends:neodb:app:${instanceUrl}`;
    const app = (await browser.storage.local.get(key))[key] as {
      clientId: string;
      clientSecret: string;
    };

    const { response, body: payload } = await fetchJsonWithTimeout(
      consentFetch('tracker'),
      `${instanceUrl}/oauth/token`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          grant_type: 'authorization_code',
          client_id: app.clientId,
          client_secret: app.clientSecret,
          redirect_uri: 'urn:ietf:wg:oauth:2.0:oob',
          code,
        }),
      },
    );

    if (!response.ok) throw new Error(`Failed to connect: ${response.statusText}`);

    const body = payload as { access_token: string };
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

<div class="connect-form">
  {#if !showCodeInput}
    <p class="alert">
      NeoDB is federated: enter the instance you use. A client is registered on it the first time,
      then you paste back a one-time code.
    </p>
    <form onsubmit={registerApp}>
      <label class="field">
        Instance URL
        <input type="url" bind:value={instanceUrl} required disabled={loading} />
      </label>

      <button class="primary" type="submit" disabled={loading}>
        {loading ? 'Registering…' : 'Get authorization code'}
      </button>
    </form>
  {:else}
    <form onsubmit={connect}>
      <label class="field">
        Authorization code
        <input type="text" bind:value={code} required disabled={loading} />
      </label>

      <div class="row">
        <button class="primary" type="submit" disabled={loading}>
          {loading ? 'Connecting…' : 'Connect'}
        </button>

        <button
          type="button"
          class="ghost"
          onclick={() => (showCodeInput = false)}
          disabled={loading}
        >
          Cancel
        </button>
      </div>
    </form>
  {/if}

  {#if status}
    <p class="alert" role="status">{status}</p>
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
  max-width: 22rem;
  margin-top: 0.6rem;
}
.row {
  display: flex;
  gap: 0.4rem;
}
</style>
