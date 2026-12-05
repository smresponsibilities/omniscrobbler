<script lang="ts">
import { browser } from 'wxt/browser';
import { applicationLedger } from '../../core/ledger/runtime';
import { validateEndpointUrl } from '../../core/net';
import { createTransport } from '../../core/e2ee/sync-engine';
import { syncHistory } from '../../core/e2ee/history-sync';

let kind = $state<'webdav' | 's3' | 'gist'>('webdav');
let endpoint = $state('');
let authorization = $state('');
let accessKeyId = $state('');
let secretAccessKey = $state('');
let region = $state('auto');
let sessionToken = $state('');
let passphrase = $state('');
let initialize = $state(false);
let busy = $state(false);
let result = $state('');

async function run() {
  if (busy) return;
  busy = true;
  result = '';
  try {
    const url = validateEndpointUrl(endpoint);
    if (url.protocol !== 'https:' || url.search || passphrase.length < 12)
      throw new Error('HTTPS and a passphrase of at least 12 characters required');
    if (kind !== 's3' && !authorization.trim())
      throw new Error('Storage authorization required');
    const origin = url.origin + '/*';
    const trustedUi = () => location.href.split('#')[0] === browser.runtime.getURL('/options.html');
    if (!trustedUi()) throw new Error('Trusted Options page required');
    if (!(await browser.permissions.request({ origins: [origin] })))
      throw new Error('Host permission denied');
    const transport = createTransport({
      kind,
      endpoint: url.href,
      gate: async () => ({
        trustedUi: trustedUi(),
        hostPermission: await browser.permissions.contains({ origins: [origin] }),
        approvedEndpoint: true,
      }),
      ...(kind !== 's3'
        ? { authorization: authorization.trim() }
        : {
            s3Credentials: {
              accessKeyId,
              secretAccessKey,
              region,
              sessionToken: sessionToken || undefined,
            },
          }),
      fetch,
    });
    if (!navigator.locks?.request) throw new Error('Sync lock unavailable');
    const added = await navigator.locks.request('omni:encrypted-history', async () =>
      syncHistory(await applicationLedger(), transport, passphrase, kind !== 'gist' && initialize),
    );
    result = 'Encrypted history synchronized. Imported ' + added + ' new local records.';
  } catch {
    result =
      'Sync did not complete. Check the endpoint, permission, credentials and passphrase. No automatic retry.';
  } finally {
    authorization = '';
    secretAccessKey = '';
    sessionToken = '';
    passphrase = '';
    busy = false;
  }
}
</script>

<section class="card">
  <h2>Encrypted history sync (preview)</h2>
  <p>
    Manually synchronize append-only history with your own storage. Pins, triage decisions,
    deletions and existing local records are not changed. No automatic delivery or retry.
  </p>
  <label
    >Storage
    <select bind:value={kind} disabled={busy}>
      <option value="webdav">WebDAV</option>
      <option value="s3">S3 / R2</option>
      <option value="gist">Existing private Gist</option>
    </select>
  </label>
  <label>HTTPS object URL <input bind:value={endpoint} disabled={busy} type="url" /></label>
  {#if kind !== 's3'}
    <label
      >Authorization (Bearer required for Gist) <input
        bind:value={authorization}
        disabled={busy}
        type="password"
        autocomplete="off"
      /></label
    >
  {:else}
    <label
      >Access key ID <input bind:value={accessKeyId} disabled={busy} autocomplete="off" /></label
    >
    <label
      >Secret access key <input
        bind:value={secretAccessKey}
        disabled={busy}
        type="password"
        autocomplete="off"
      /></label
    >
    <label>Region <input bind:value={region} disabled={busy} /></label>
    <label
      >Session token (optional) <input
        bind:value={sessionToken}
        disabled={busy}
        type="password"
        autocomplete="off"
      /></label
    >
  {/if}
  <label
    >Passphrase <input
      bind:value={passphrase}
      disabled={busy}
      type="password"
      autocomplete="off"
    /></label
  >
  <label
    ><input type="checkbox" bind:checked={initialize} disabled={busy || kind === 'gist'} /> Create object only if missing</label
  >
  <button onclick={run} disabled={busy || !endpoint || passphrase.length < 12}
    >Synchronize encrypted history</button
  >
  <p role="status">{result}</p>
</section>
