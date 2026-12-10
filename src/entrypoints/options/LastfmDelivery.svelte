<script lang="ts">
import { onMount } from 'svelte';
import MusicAutoSession from './MusicAutoSession.svelte';
import BackgroundMusic from './BackgroundMusic.svelte';
import { browser } from 'wxt/browser';
import { requestDataConsent } from '../../core/data-consent';
import {
  LASTFM_ORIGIN,
  LASTFM_RECEIPTS_KEY,
  beginLastfm,
  finishLastfm,
  sendLastfm,
  listLastfmReceipts,
  type LastfmSession,
} from '../../core/lastfm-delivery';
import { onLocalChange } from '../../core/storage';
import { withForegroundMusic } from '../../core/music-background';
import type { ListenReceipt } from '../../core/listenbrainz-delivery';
import type { ObservedListen } from '../../core/music-observation';
let { rows }: { rows: ObservedListen[] } = $props();
let key = $state('');
let secret = $state('');
let pending = $state<{ token: string; url: string } | null>(null);
let session = $state<LastfmSession | null>(null);
let selected = $state('');
let receipts = $state<ListenReceipt[]>([]);
let busy = $state(true);
let autoActive = $state(false);
let backgroundActive = $state(false);
let note = $state('');
let disposed = false;
const available = $derived(
  rows.filter((row) => !receipts.some((receipt) => receipt.id === row.id)).slice(0, 100),
);
const listen = $derived(available.find((row) => row.id === selected));
async function refresh() {
  try {
    const result = await listLastfmReceipts();
    if (!disposed) receipts = result;
  } catch {
    if (!disposed) note = 'Unable to read Last.fm receipts.';
  }
}
onMount(() => {
  void refresh().finally(() => (busy = false));
  const off = onLocalChange(
    () => void refresh(),
    (k) => k === LASTFM_RECEIPTS_KEY,
  );
  return () => {
    disposed = true;
    key = '';
    secret = '';
    pending = null;
    session = null;
    off();
  };
});
function reset() {
  pending = null;
  session = null;
}
async function host() {
  try {
    note = (await browser.permissions.request({ origins: [LASTFM_ORIGIN] }))
      ? 'Last.fm host granted.'
      : 'Access denied.';
  } catch {
    note = 'Unable to grant access.';
  }
}
async function consent() {
  note = (await requestDataConsent('tracker'))
    ? 'Tracker data permission granted.'
    : 'Permission denied.';
}
async function begin() {
  busy = true;
  reset();
  try {
    pending = await beginLastfm(key.trim(), secret.trim());
    note = 'Open the authorization link, approve access, then finish authorization.';
  } catch {
    note = 'Unable to start authorization.';
  } finally {
    busy = false;
  }
}
async function finish() {
  if (!pending) return;
  busy = true;
  try {
    session = await finishLastfm(key.trim(), secret.trim(), pending.token);
    pending = null;
    note = 'Authorized account: ' + session.name;
  } catch {
    note = 'Authorization not completed. Approve the link or start again.';
  } finally {
    busy = false;
  }
}
async function send() {
  if (
    autoActive ||
    backgroundActive ||
    !listen ||
    !session ||
    !window.confirm('Submit this observed listen to Last.fm account ' + session.name + '?')
  )
    return;
  busy = true;
  try {
    const id = listen.id;
    const auth = session;
    const apiKey = key.trim();
    const apiSecret = secret.trim();
    const outcome = await withForegroundMusic('lastfm', () =>
      sendLastfm(id, apiKey, apiSecret, auth),
    );
    note =
      outcome === 'accepted'
        ? 'Last.fm accepted the listen.'
        : outcome === 'rejected'
          ? 'Last.fm rejected the listen. No retry scheduled.'
          : 'Outcome uncertain. Check provider history; do not resend blindly.';
    await refresh();
  } catch {
    note = 'Unable to submit. Check account and receipts.';
    await refresh();
  } finally {
    busy = false;
  }
}
</script>

<details class="card">
  <summary>Last.fm delivery</summary>
  <p class="muted">
    Requires your own registered Last.fm API application credentials. Authorization happens on
    Last.fm, not in OmniScrobbler. No account password or persistent API secret. Confirm an
    individual listen or explicitly authorize a temporary automatic session. Rejected and uncertain
    requests are not replayed.
  </p>
  <div class="split">
    <button disabled={busy || autoActive || backgroundActive} onclick={host}
      >Allow Last.fm access</button
    ><button disabled={busy || autoActive || backgroundActive} onclick={consent}
      >Allow tracker data access</button
    >
  </div>
  <label class="field"
    >Last.fm API key <input
      bind:value={key}
      disabled={busy || autoActive || backgroundActive}
      maxlength="32"
      autocomplete="off"
      oninput={reset}
    /></label
  >
  <label class="field"
    >Last.fm application secret <input
      type="password"
      bind:value={secret}
      disabled={busy || autoActive || backgroundActive}
      maxlength="32"
      autocomplete="off"
      oninput={reset}
    /></label
  >
  <button disabled={busy || autoActive || backgroundActive || !key || !secret} onclick={begin}
    >Start Last.fm authorization</button
  >
  {#if pending}<a href={pending.url} target="_blank" rel="noopener noreferrer"
      >Approve access on Last.fm</a
    ><button disabled={busy || autoActive || backgroundActive} onclick={finish}
      >Finish authorization</button
    >{/if}
  {#if session}<p>Authorized account: {session.name}</p>
    <button
      disabled={busy || autoActive || backgroundActive}
      onclick={() => {
        reset();
        key = '';
        secret = '';
        note = 'Session cleared from this view.';
      }}>Clear session</button
    >{/if}
  <label class="field"
    >Observed listen for Last.fm <select
      bind:value={selected}
      disabled={busy || autoActive || backgroundActive}
      ><option value="">Choose one</option>{#each available as row (row.id)}<option value={row.id}
          >{row.artist} — {row.title} · {new Date(row.listenedAt).toLocaleString()}</option
        >{/each}</select
    ></label
  >
  <button
    class="primary"
    disabled={busy || autoActive || backgroundActive || !session || !listen}
    onclick={send}>Submit selected listen to Last.fm</button
  >
  <MusicAutoSession
    provider="lastfm"
    account={session?.name ?? ''}
    disabled={busy || backgroundActive}
    receipts={listLastfmReceipts}
    send={(id, signal, guard) => {
      if (!session) throw new Error('Last.fm authorization expired.');
      return sendLastfm(id, key.trim(), secret.trim(), session, signal, guard);
    }}
    onactive={(value) => (autoActive = value)}
  />
  <BackgroundMusic
    provider="lastfm"
    disabled={busy || autoActive}
    authorization={() =>
      session
        ? {
            provider: 'lastfm',
            account: session.name,
            apiKey: key.trim(),
            secret: secret.trim(),
            session,
          }
        : undefined}
    onactive={(value) => (backgroundActive = value)}
  />
  {#if note}<p role="status">{note}</p>{/if}
  <p>{receipts.length} durable Last.fm attempt(s)</p>
  {#each receipts.slice(-20).reverse() as receipt (receipt.id)}<p>
      {receipt.account} · {receipt.outcome} · {new Date(receipt.at).toLocaleString()}
    </p>{/each}
</details>

<style>
p {
  overflow-wrap: anywhere;
}
</style>
