<script lang="ts">
import { hasDataConsent, onDataConsentChange, requestDataConsent } from '../../core/data-consent';
import { onMount } from 'svelte';
import { applicationLedger, usesLedger } from '../../core/ledger/runtime';
import type { DeviceCodeInfo, ScrobbleEvent } from '../../types';
import TraktDeviceCode from './TraktDeviceCode.svelte';
import { get, onLocalChange } from '../../core/storage';
import { setNowPlaying } from '../../core/now-playing';
import { accountRows, type AccountRow } from '../../core/account-state';
import { registry } from '../../backends';
import { connectorLabel } from '../../ui/connector-groups';
import { formatRelativeTime, kindLabel } from '../../ui/format';
import KitsuConnect from './KitsuConnect.svelte';
import NeoDBConnect from './NeoDBConnect.svelte';
import HardcoverConnect from './HardcoverConnect.svelte';
import KOSyncConnect from './KOSyncConnect.svelte';
import WebhookConnect from './WebhookConnect.svelte';
import RyotConnect from './RyotConnect.svelte';
import TriagePanel from '../../ui/TriagePanel.svelte';
import DiagnosticPanel from '../../ui/DiagnosticPanel.svelte';

// Backends whose connect flow needs its own form instead of a single button.
const INLINE_FORMS = new Set([
  'disabled',
  'instance-oauth',
  'instance-api-token',
  'personal-access-token',
  'kosync-userkey',
  'webhook-config',
]);

function capability(id: string) {
  return registry.find((entry) => entry.id === id)?.capabilities;
}

function inlineForm(id: string): boolean {
  return INLINE_FORMS.has(capability(id)?.uiAuthKind ?? '');
}

let rows = $state<AccountRow[]>([]);
let loading = $state(true);
let loadError = $state('');
let deliveryHistoryUnavailable = $state(false);
let busy = $state<string | null>(null);
let openForm = $state<string | null>(null);
let consentById = $state<Record<string, boolean>>({});
let nowPlayingById = $state<Record<string, boolean>>({});
let connectionError = $state('');
let connectionNotice = $state('');
let deviceCode = $state<DeviceCodeInfo | null>(null);
let controller: AbortController | undefined;

let refreshVersion = 0;
async function readDeliveryHistory(): Promise<ScrobbleEvent[]> {
  if (!usesLedger()) return (await get('history')) ?? [];
  const ledger = await applicationLedger();
  return (await Promise.all(registry.map((backend) => ledger.accountEvidence(backend.id)))).flat();
}

async function refresh() {
  const version = ++refreshVersion;
  try {
    const [history, settings] = await Promise.all([
      readDeliveryHistory().catch(() => undefined),
      get('settings'),
    ]);
    const nextRows = await accountRows(registry, history ?? []);
    const permissions = await Promise.all(
      registry.map(async (backend) => {
        const feature = backend.capabilities.consentFeature;
        return [backend.id, await hasDataConsent(feature)] as const;
      }),
    );
    if (version !== refreshVersion) return;
    rows = nextRows;
    deliveryHistoryUnavailable = history === undefined;
    consentById = Object.fromEntries(permissions);
    nowPlayingById =
      settings?.nowPlaying && typeof settings.nowPlaying === 'object' ? settings.nowPlaying : {};
    loadError = '';
  } catch {
    if (version === refreshVersion) loadError = 'Unable to load accounts. Try again.';
  } finally {
    if (version === refreshVersion) loading = false;
  }
}

function connectedForm() {
  openForm = null;
  void refresh();
}

function supports(id: string): string {
  const backend = registry.find((entry) => entry.id === id);
  return (backend?.supports ?? []).map(kindLabel).join(', ');
}

async function connect(id: string) {
  if (busy || deliveryHistoryUnavailable) return;
  busy = id;
  connectionError = '';
  connectionNotice = '';
  const attempt = new AbortController();
  controller = attempt;
  try {
    const caps = capability(id);
    if (!caps || caps.connectionAvailability !== 'active') throw new Error('Connection disabled.');
    if (!(await requestDataConsent(caps.consentFeature)))
      throw new Error('Data transmission not allowed.');
    attempt.signal.throwIfAborted();
    await registry
      .find((backend) => backend.id === id)
      ?.connect(
        caps.uiAuthKind === 'device-code'
          ? (info) => {
              if (!attempt.signal.aborted) deviceCode = info;
            }
          : undefined,
        attempt.signal,
      );
  } catch (error) {
    if (!attempt.signal.aborted)
      connectionError = error instanceof Error ? error.message : String(error);
  } finally {
    attempt.abort();
    controller = undefined;
    deviceCode = null;
    await refresh();
    busy = null;
  }
}

async function disconnect(id: string) {
  if (busy) return;
  busy = id;
  connectionError = '';
  connectionNotice = '';
  const localOnly = deliveryHistoryUnavailable;
  try {
    await registry.find((backend) => backend.id === id)?.disconnect({ localOnly });
    if (openForm === id) openForm = null;
    if (localOnly)
      connectionNotice = 'Local credentials removed. No request was sent to the service.';
  } catch {
    connectionError = 'Could not disconnect the account. Check its status before retrying.';
  } finally {
    await refresh();
    busy = null;
  }
}

async function allowTransmission(id: string) {
  if (busy || deliveryHistoryUnavailable) return;
  busy = id;
  connectionError = '';
  try {
    const caps = capability(id);
    if (!caps || !(await requestDataConsent(caps.consentFeature))) {
      connectionError = 'Data transmission remains paused.';
    }
  } catch {
    connectionError = 'Could not update data transmission permission. Check its status.';
  } finally {
    await refresh();
    busy = null;
  }
}

async function toggleNowPlaying(id: string, enabled: boolean) {
  if (busy || deliveryHistoryUnavailable) return;
  busy = id;
  connectionError = '';
  try {
    await setNowPlaying(id, enabled);
  } catch {
    connectionError = 'Could not update now-playing for this destination.';
  } finally {
    await refresh();
    busy = null;
  }
}

onMount(() => {
  void refresh();
  const unsubscribe = onDataConsentChange(() => void refresh());
  const unsubscribeStorage = onLocalChange(() => void refresh());
  return () => {
    refreshVersion++;
    controller?.abort();
    unsubscribe();
    unsubscribeStorage();
  };
});
</script>

<section class="card">
  <h2>Accounts</h2>
  <p class="muted">
    Tracking history stays local unless you enable a connected service or another optional network
    feature. Disconnecting removes its stored token; your local history is untouched.
  </p>

  {#if connectionError}<p class="alert danger" role="alert">{connectionError}</p>{/if}
  {#if connectionNotice}<p role="status">{connectionNotice}</p>{/if}
  {#if loading}
    <p role="status" class="muted">Loading accounts…</p>
  {:else if loadError}
    <p role="alert">{loadError}</p>
    <button class="ghost" onclick={() => void refresh()}>Retry loading accounts</button>
  {:else if rows.length === 0}
    <p class="empty">No backends registered.</p>
  {:else}
    {#if deliveryHistoryUnavailable}
      <p class="alert" role="alert">
        Delivery history is unavailable. You can remove saved credentials from this browser without
        contacting the service. Connecting, editing and transmission controls are paused.
        <a href="#history">Open History recovery</a>
      </p>
    {/if}
    <ul>
      {#each rows as entry (entry.id)}
        <li>
          <div class="head">
            <span class="name">{connectorLabel(entry.id)}</span>
            <span class="badge" class:ok={entry.connected}>
              {entry.connected ? (entry.accountName ?? 'connected') : 'not connected'}
            </span>
            <span class="muted supports">{supports(entry.id)}</span>
            <span class="muted delivery">
              {deliveryHistoryUnavailable
                ? 'Delivery status unavailable'
                : entry.lastDeliveryAt
                  ? `last delivery ${formatRelativeTime(entry.lastDeliveryAt)}`
                  : 'no deliveries yet'}
            </span>
            <div class="actions">
              {#if deliveryHistoryUnavailable}
                {#if entry.connected || entry.hasLocalAccountData}
                  <button disabled={busy !== null} onclick={() => disconnect(entry.id)}>
                    Remove local credentials
                  </button>
                {/if}
              {:else if entry.connected && inlineForm(entry.id)}
                <button class="ghost" disabled={busy !== null} onclick={() => disconnect(entry.id)}>
                  Disconnect
                </button>
                <button
                  disabled={busy !== null}
                  onclick={() => (openForm = openForm === entry.id ? null : entry.id)}
                >
                  {openForm === entry.id ? 'Close' : 'Edit'}
                </button>
              {:else if entry.connected}
                <button disabled={busy !== null} onclick={() => disconnect(entry.id)}>
                  Disconnect
                </button>
              {:else if !inlineForm(entry.id)}
                <button class="primary" disabled={busy !== null} onclick={() => connect(entry.id)}>
                  Connect
                </button>
              {:else}
                <button
                  disabled={busy !== null}
                  onclick={() => (openForm = openForm === entry.id ? null : entry.id)}
                >
                  {openForm === entry.id ? 'Cancel' : 'Connect'}
                </button>
              {/if}
            </div>
          </div>

          {#if !deliveryHistoryUnavailable && entry.connected && capability(entry.id)?.supportsNowPlaying}
            <label class="now-playing">
              <input
                type="checkbox"
                checked={nowPlayingById[entry.id] === true}
                disabled={busy !== null}
                onchange={(event) => void toggleNowPlaying(entry.id, event.currentTarget.checked)}
              />
              Publish now playing
            </label>
          {/if}

          {#if !deliveryHistoryUnavailable && capability(entry.id)?.uiAuthKind === 'device-code' && busy === entry.id}
            <TraktDeviceCode
              info={deviceCode}
              oncancel={() => {
                deviceCode = null;
                controller?.abort();
              }}
            />
          {/if}
          {#if !deliveryHistoryUnavailable && entry.connected && consentById[entry.id] === false}
            <p class="muted">Data transmission paused.</p>
            <button disabled={busy !== null} onclick={() => allowTransmission(entry.id)}>
              Allow data transmission
            </button>
          {/if}
          {#if entry.lastError && !entry.connected}
            <p class="alert danger" role="alert">{entry.lastError}</p>
          {:else if entry.lastError}
            <p class="alert" role="status">{entry.lastError}</p>
          {/if}

          {#if !deliveryHistoryUnavailable && openForm === entry.id}
            {#if capability(entry.id)?.uiAuthKind === 'disabled'}
              <KitsuConnect onsuccess={connectedForm} />
            {:else if capability(entry.id)?.uiAuthKind === 'instance-oauth'}
              <NeoDBConnect onsuccess={connectedForm} />
            {:else if capability(entry.id)?.uiAuthKind === 'personal-access-token'}
              <HardcoverConnect onsuccess={connectedForm} />
            {:else if capability(entry.id)?.uiAuthKind === 'kosync-userkey'}
              <KOSyncConnect onsuccess={connectedForm} />
            {:else if capability(entry.id)?.uiAuthKind === 'webhook-config'}
              <WebhookConnect onsuccess={connectedForm} />
            {:else if capability(entry.id)?.uiAuthKind === 'instance-api-token'}
              <RyotConnect onsuccess={connectedForm} />
            {/if}
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
</section>
<TriagePanel />
<DiagnosticPanel />

<style>
p {
  margin: 0.4rem 0 0;
}

ul {
  list-style: none;
  padding: 0;
  margin: 0.5rem 0 0;
}

li {
  border-top: 1px solid var(--border);
  padding: 0.6rem 0;
}

li:first-child {
  border-top: none;
}

.head {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1.5fr) auto;
  grid-template-areas: 'name status supports actions' 'name status delivery actions';
  align-items: center;
  gap: 0.25rem 0.5rem;
}
.name {
  grid-area: name;
  font-weight: 650;
  overflow-wrap: anywhere;
}
.head > .badge {
  grid-area: status;
  justify-self: start;
  max-width: 100%;
  overflow-wrap: anywhere;
}
.supports {
  grid-area: supports;
}
.delivery {
  grid-area: delivery;
}
.actions {
  grid-area: actions;
  display: flex;
  flex-wrap: wrap;
  gap: 0.25rem;
  justify-content: flex-end;
}
.now-playing {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  margin-top: 0.45rem;
  color: var(--muted);
  font-size: 0.85rem;
}
@media (max-width: 900px) {
  .head {
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-areas: 'name actions' 'status actions' 'supports supports' 'delivery delivery';
  }
}
</style>
