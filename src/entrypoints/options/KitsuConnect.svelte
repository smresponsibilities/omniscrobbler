<script lang="ts">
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
    const response = await fetch('https://kitsu.io/api/oauth/token', {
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

<div class="kitsu-connect">
  <h3>Connect to Kitsu</h3>
  <p class="warning">
    This form sends your credentials directly and securely to kitsu.io to obtain an access token.
    Your password is never stored or logged anywhere.
  </p>

  <form onsubmit={connect}>
    <label>
      Email
      <input type="email" bind:value={email} required disabled={loading} />
    </label>

    <label>
      Password
      <input type="password" bind:value={password} required disabled={loading} />
    </label>

    <button type="submit" disabled={loading}>
      {loading ? 'Connecting...' : 'Connect'}
    </button>
  </form>

  {#if status}
    <p class="status">{status}</p>
  {/if}
</div>

<style>
.kitsu-connect {
  border: 1px solid #ccc;
  padding: 1rem;
  border-radius: 4px;
  margin-bottom: 1rem;
}
.warning {
  font-size: 0.9rem;
  color: #666;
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
</style>
