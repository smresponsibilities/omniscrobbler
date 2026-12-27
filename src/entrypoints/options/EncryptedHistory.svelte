<script lang="ts">
import { browser } from 'wxt/browser';
import { applicationLedger, applicationLedgerDatabase } from '../../core/ledger/runtime';
import { readSyncedAudits, type SyncedAudit } from '../../core/e2ee/state-sync';
import { onMount } from 'svelte';
import {
  hasDataConsent,
  onDataConsentChange,
  requestDataConsent,
  requireDataConsent,
  type ConsentFeature,
} from '../../core/data-consent';
import { validateEndpointUrl } from '../../core/net';
import { createTransport } from '../../core/e2ee/sync-engine';
import { syncHistory, SyncPhaseError } from '../../core/e2ee/history-sync';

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
let failure = $state('');
let auditError = $state(false);
const firefox = import.meta.env.BROWSER === 'firefox';
const feature = $derived(kind === 'gist' ? 'encrypted-history-import' : 'encrypted-history');
let consentedFor = $state<ConsentFeature | null>(null);
const consented = $derived(!firefox || consentedFor === feature);
let consentRevision = 0;
let audits = $state<readonly SyncedAudit[]>([]);

async function refreshAudits() {
  audits = await readSyncedAudits(await applicationLedgerDatabase());
}

async function refreshConsent(selected: ConsentFeature) {
  const revision = ++consentRevision;
  const allowed = await hasDataConsent(selected);
  if (revision === consentRevision) consentedFor = allowed ? selected : null;
}

$effect(() => {
  if (firefox) void refreshConsent(feature);
});

onMount(() => {
  void refreshAudits().catch(() => (auditError = true));
  if (!firefox) return;
  const unsubscribe = onDataConsentChange(() => void refreshConsent(feature));
  return () => {
    consentRevision++;
    unsubscribe();
  };
});

async function allowData() {
  if (busy || consented) return;
  busy = true;
  failure = '';
  result = '';
  try {
    // This click grants data consent only. The next, separate sync click can request the
    // native host permission with fresh user activation and invoke the one-shot transfer.
    const selected = feature;
    const approved = await requestDataConsent(selected);
    await refreshConsent(selected);
    if (!approved || !consented) failure = 'Encrypted history data access was not allowed.';
  } finally {
    busy = false;
  }
}

function clearCredentials() {
  authorization = '';
  accessKeyId = '';
  secretAccessKey = '';
  sessionToken = '';
  initialize = false;
  result = '';
  failure = '';
}

async function run() {
  if (busy || !consented) return;
  busy = true;
  result = '';
  failure = '';
  let stage = 'endpoint validation';
  try {
    const url = validateEndpointUrl(endpoint);
    if (url.protocol !== 'https:' || url.search || passphrase.length < 12)
      throw new Error('HTTPS and a passphrase of at least 12 characters required');
    if (kind !== 's3' && !authorization.trim()) throw new Error('Storage authorization required');
    const origin = url.protocol + '//' + url.hostname + '/*';
    const selected = feature;
    const trustedUi = () => location.href.split('#')[0] === browser.runtime.getURL('/options.html');
    if (!trustedUi()) throw new Error('Trusted Options page required');
    stage = 'host permission';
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
      fetch: async (url, init) => {
        // Live authorization governs the final HTTP request, not just the form state or
        // the first read. A revocation before a later conditional PUT prevents that PUT.
        const [hasHost] = await Promise.all([
          browser.permissions.contains({ origins: [origin] }),
          requireDataConsent(selected),
        ]);
        if (!hasHost || !trustedUi()) throw new Error('Sync authorization changed');
        return fetch(url, init);
      },
    });
    stage = 'encrypted transfer';
    if (!navigator.locks?.request) throw new Error('Sync lock unavailable');
    const added = await navigator.locks.request('omni:encrypted-history', async () =>
      syncHistory(
        await applicationLedger(),
        transport,
        passphrase,
        kind !== 'gist' && initialize,
        await applicationLedgerDatabase(),
      ),
    );
    stage = 'local projection';
    result = transport.readOnly
      ? 'Read-only import complete. Imported ' + added + ' new local records.'
      : 'Encrypted history synchronized. Imported ' + added + ' new local records.';
    try {
      await refreshAudits();
      auditError = false;
    } catch {
      auditError = true;
    }
  } catch (error) {
    if (error instanceof SyncPhaseError) stage = error.phase;
    failure =
      'Sync did not complete (' +
      stage +
      '). Check the endpoint, permission, credentials and passphrase. No automatic retry.';
  } finally {
    authorization = '';
    accessKeyId = '';
    secretAccessKey = '';
    sessionToken = '';
    initialize = false;
    passphrase = '';
    busy = false;
  }
}
</script>

<section class="card">
  <h2>Encrypted history sync (preview)</h2>
  <p>
    Manually synchronize append-only history, missing user pins and read-only triage evidence.
    Existing records and pins are preserved. Conflicting pin choices block sync. No remote deletion,
    receipt changes, automatic delivery or retry.
  </p>
  <label
    >Storage
    <select bind:value={kind} disabled={busy} onchange={clearCredentials}>
      <option value="webdav">WebDAV</option>
      <option value="s3">S3 / R2</option>
      <option value="gist">Existing private Gist (read-only)</option>
    </select>
  </label>
  {#if kind === 'gist'}
    <p>
      Gist supports encrypted recovery only. GitHub does not guarantee atomic conditional writes.
    </p>
  {/if}
  <label
    >HTTPS object URL <input
      bind:value={endpoint}
      disabled={busy}
      type="url"
      oninput={clearCredentials}
    /></label
  >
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
    ><input type="checkbox" bind:checked={initialize} disabled={busy || kind === 'gist'} /> Create object
    only if missing</label
  >
  {#if firefox && !consented}
    {#if kind === 'gist'}
      <p>
        Firefox asks to use your storage credential for the read-only import. Allowing it does not
        run an import.
      </p>
    {:else}
      <p>
        Firefox requires separate data consent for your storage credentials and encrypted history,
        including source URLs, titles, and activity. Allowing data access does not run a sync.
      </p>
    {/if}
    <button onclick={allowData} disabled={busy}>Allow encrypted history data</button>
  {/if}
  <button onclick={run} disabled={busy || !consented || !endpoint || passphrase.length < 12}
    >{kind === 'gist' ? 'Import encrypted history' : 'Synchronize encrypted history'}</button
  >
  {#if failure}<p role="alert">{failure}</p>{/if}
  <p role="status">{result}</p>
  <h3>Synced triage evidence (read-only)</h3>
  {#if auditError}
    <p role="alert">Unable to load synchronized evidence. Reload to retry.</p>
  {:else}
    {#each audits as row (row.key)}
      <p>{row.audit.action} · {new Date(row.audit.at).toLocaleString()} · {row.key}</p>
    {:else}
      <p>No synchronized triage evidence.</p>
    {/each}
  {/if}
</section>
