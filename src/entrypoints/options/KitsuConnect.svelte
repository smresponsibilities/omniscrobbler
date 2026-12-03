<script lang="ts">
import { consentFetch, requestDataConsent } from '../../core/data-consent';
import { browser } from 'wxt/browser';

let { onsuccess } = $props<{ onsuccess?: () => void }>();

let email = $state('');
let password = $state('');
let status = $state('');
let loading = $state(false);

const TOKEN_KEY = 'backends:kitsu';

async function connect(e: Event) {
  e.preventDefault();
  if (!email || !password) {
    status = 'Please enter both email and password.';
    return;
  }
  loading = true;
  status = '';

  try {
    if (!(await requestDataConsent('tracker'))) throw new Error('Data transmission not allowed.');
    const response = await consentFetch('tracker')('https://kitsu.io/api/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        grant_type: 'password',
        username: email,
        password: password,
      }),
    });

    // Erase password immediately after the call
    password = '';

    if (!response.ok) {
      throw new Error(`Failed to connect: ${response.statusText}`);
    }

    const body = await response.json();
    await browser.storage.local.set({
      [TOKEN_KEY]: {
        accessToken: body.access_token,
        refreshToken: body.refresh_token,
        expiresAt: Date.now() + body.expires_in * 1000,
      },
    });

    status = 'Successfully connected!';
    email = ''; // Clear email too
    if (onsuccess) onsuccess();
  } catch (err) {
    status = err instanceof Error ? err.message : String(err);
  } finally {
    loading = false;
  }
}
</script>

<div class="connect-form">
  <p class="alert">
    This form sends your credentials straight to kitsu.io to obtain an access token. They are never
    stored or logged anywhere else.
  </p>

  <form onsubmit={connect}>
    <label class="field">
      Email
      <input type="email" bind:value={email} required disabled={loading} />
    </label>

    <label class="field">
      Password
      <input type="password" bind:value={password} required disabled={loading} />
    </label>

    <button class="primary" type="submit" disabled={loading}>
      {loading ? 'Connecting…' : 'Connect'}
    </button>
  </form>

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
  max-width: 20rem;
  margin-top: 0.6rem;
}
button {
  align-self: flex-start;
}
</style>
