<script lang="ts">
import { requestDataConsent } from '../../core/data-consent';
import { connectHardcover } from '../../backends/hardcover';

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
    await connectHardcover(token);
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
