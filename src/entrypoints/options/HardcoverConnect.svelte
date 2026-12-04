<script lang="ts">
import { consentFetch, requestDataConsent } from '../../core/data-consent';
import { saveHardcoverToken, HARDCOVER_GRAPHQL_ENDPOINT } from '../../backends/hardcover';

let { onsuccess } = $props<{ onsuccess?: () => void }>();

let token = $state('');
let status = $state('');
let loading = $state(false);

async function connect(e: Event) {
  e.preventDefault();
  if (!token.trim()) {
    status = 'Please enter your Hardcover API token.';
    return;
  }
  loading = true;
  status = '';

  try {
    if (!(await requestDataConsent('tracker'))) throw new Error('Data transmission not allowed.');
    const res = await consentFetch('tracker')(HARDCOVER_GRAPHQL_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        authorization: `Bearer ${token.trim()}`,
      },
      body: JSON.stringify({
        query: `
          query Me {
            me {
              id
              username
            }
          }
        `,
      }),
    });

    if (!res.ok) {
      throw new Error(`Hardcover error: ${res.status}`);
    }

    const payload = await res.json();
    if (payload.errors && payload.errors.length > 0) {
      throw new Error(payload.errors[0].message);
    }

    if (!Array.isArray(payload.data?.me) || !Number.isSafeInteger(payload.data.me[0]?.id))
      throw new Error('Hardcover account could not be verified.');
    await saveHardcoverToken(token);
    token = '';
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
      API Token (get one at <a
        href="https://hardcover.app/account/api"
        target="_blank"
        rel="noopener">hardcover.app/account/api</a
      >)
      <input type="password" bind:value={token} placeholder="Bearer token" disabled={loading} />
    </label>
    <button type="submit" class="primary" disabled={loading}>
      {loading ? 'Connecting…' : 'Save Token'}
    </button>
  </form>
  {#if status}
    <p class="status" class:error={status.includes('error') || status.includes('Failed')}>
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
