<script lang="ts">
import { onMount } from 'svelte';
import MusicAutoSession from './MusicAutoSession.svelte';
import BackgroundMusic from './BackgroundMusic.svelte';
import { browser } from 'wxt/browser';
import { requestDataConsent } from '../../core/data-consent';
import { supportsListenBrainzDelivery } from '../../core/listenbrainz-capability';
import {
  LISTENBRAINZ_ORIGIN,
  MUSIC_RECEIPTS_KEY,
  ListenBrainzRateLimitError,
  listMusicReceipts,
  submitObservedListen,
  validateListenBrainz,
  publishNowPlaying,
  type ListenReceipt,
} from '../../core/listenbrainz-delivery';
import { currentMusic } from '../../core/music-capture';
import { withForegroundMusic } from '../../core/music-background';
import { onLocalChange } from '../../core/storage';
import type { ObservedListen } from '../../core/music-observation';
let { rows }: { rows: ObservedListen[] } = $props();
let token = $state('');
let account = $state('');
let selected = $state('');
let receipts = $state<ListenReceipt[]>([]);
let busy = $state(true);
let autoActive = $state(false);
let backgroundActive = $state(false);
let note = $state('');
let disposed = false;
const deliverySupported = supportsListenBrainzDelivery();
const available = $derived(
  rows.filter((row) => !receipts.some((receipt) => receipt.id === row.id)).slice(0, 100),
);
const listen = $derived(available.find((row) => row.id === selected));
async function refresh() {
  try {
    const result = await listMusicReceipts();
    if (!disposed) receipts = result;
  } catch {
    if (!disposed) note = 'Unable to read delivery receipts.';
  }
}
onMount(() => {
  void refresh().finally(() => (busy = false));
  const off = onLocalChange(
    () => void refresh(),
    (key) => key === MUSIC_RECEIPTS_KEY,
  );
  return () => {
    disposed = true;
    token = '';
    account = '';
    off();
  };
});
async function host() {
  try {
    note = (await browser.permissions.request({ origins: [LISTENBRAINZ_ORIGIN] }))
      ? 'ListenBrainz host granted.'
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
async function validate() {
  busy = true;
  account = '';
  note = '';
  try {
    account = await validateListenBrainz(token.trim());
    note = 'Validated account: ' + account;
  } catch (error) {
    note =
      error instanceof ListenBrainzRateLimitError
        ? error.message
        : 'Validation failed. Check token and permissions.';
  } finally {
    busy = false;
  }
}
async function presence() {
  if (!account || busy || autoActive || backgroundActive) return;
  busy = true;
  try {
    const sample = await currentMusic();
    if (!sample) {
      note = 'No unique fresh active track observed.';
      return;
    }
    if (
      !window.confirm(
        'Publish Now Playing: ' + sample.artist + ' — ' + sample.title + ' to ' + account + '?',
      )
    )
      return;
    const target = account;
    const credential = token.trim();
    const result = await withForegroundMusic('listenbrainz', () =>
      publishNowPlaying(sample, target, credential),
    );
    note =
      result === 'accepted'
        ? 'Now Playing accepted; no completed listen submitted.'
        : 'Presence outcome uncertain; no replay scheduled.';
  } catch (error) {
    note =
      error instanceof ListenBrainzRateLimitError
        ? error.message
        : 'Unable to publish presence. Check playback, account and permission.';
  } finally {
    busy = false;
  }
}
async function send() {
  if (
    autoActive ||
    backgroundActive ||
    !listen ||
    !account ||
    !window.confirm('Submit this observed listen to ListenBrainz account ' + account + '?')
  )
    return;
  busy = true;
  try {
    const id = listen.id;
    const target = account;
    const credential = token.trim();
    const outcome = await withForegroundMusic('listenbrainz', () =>
      submitObservedListen(id, target, credential),
    );
    note =
      outcome === 'accepted'
        ? 'ListenBrainz accepted the request.'
        : outcome === 'rejected'
          ? 'Request rejected. No retry is scheduled.'
          : 'Outcome uncertain. Check your provider history; do not resend blindly.';
    await refresh();
  } catch (error) {
    note =
      error instanceof ListenBrainzRateLimitError
        ? error.message
        : 'Unable to submit. Check permissions, account and receipts.';
    await refresh();
  } finally {
    busy = false;
    token = '';
    account = '';
  }
}
</script>

<details class="card">
  <summary>ListenBrainz delivery</summary>
  {#if deliverySupported}
    <p class="muted">
      Send one qualified locally observed listen after reviewing the account and track, or
      explicitly enable a temporary automatic session. No imported or manually entered sessions.
      Token stays in this view unless background delivery is separately authorized. Accepted and
      uncertain receipts remain after local music history is cleared to prevent replay. Even
      rejected requests are not automatically retried.
    </p>
    <div class="split">
      <button onclick={host} disabled={busy || autoActive || backgroundActive}
        >Allow ListenBrainz access</button
      ><button onclick={consent} disabled={busy || autoActive || backgroundActive}
        >Allow tracker data access</button
      >
    </div>
    <label class="field"
      >ListenBrainz user token <input
        type="password"
        autocomplete="off"
        bind:value={token}
        disabled={busy || autoActive || backgroundActive}
        oninput={() => (account = '')}
      /></label
    >
    <button onclick={validate} disabled={busy || autoActive || backgroundActive || !token.trim()}
      >Validate account</button
    >
    {#if account}<p>Account: {account}</p>
      <button disabled={busy || autoActive || backgroundActive} onclick={presence}
        >Publish current track as Now Playing</button
      >{/if}
    <label class="field"
      >Observed listen <select
        bind:value={selected}
        disabled={busy || autoActive || backgroundActive}
        ><option value="">Choose one</option>{#each available as row (row.id)}<option value={row.id}
            >{row.artist} — {row.title} · {new Date(row.listenedAt).toLocaleString()}</option
          >{/each}</select
      ></label
    >
    <button
      class="primary"
      disabled={busy || autoActive || backgroundActive || !account || !listen}
      onclick={send}>Submit selected listen</button
    >
    <MusicAutoSession
      provider="listenbrainz"
      {account}
      disabled={busy || backgroundActive}
      receipts={listMusicReceipts}
      send={(id, signal, guard) => submitObservedListen(id, account, token.trim(), signal, guard)}
      onactive={(value) => (autoActive = value)}
    />
    <BackgroundMusic
      provider="listenbrainz"
      disabled={busy || autoActive}
      authorization={() =>
        account && token.trim()
          ? { provider: 'listenbrainz', account, token: token.trim() }
          : undefined}
      onactive={(value) => (backgroundActive = value)}
    />
  {:else}
    <p class="muted">
      ListenBrainz delivery requires Firefox. Local audio capture and imports still work here.
    </p>
  {/if}
  {#if note}<p role="status">{note}</p>{/if}
  <p>{receipts.length} durable delivery attempt(s)</p>
  {#each receipts.slice(-20).reverse() as receipt (receipt.id)}<p>
      {receipt.account} · {receipt.outcome} · {new Date(receipt.at).toLocaleString()}
    </p>{/each}
</details>

<style>
p {
  overflow-wrap: anywhere;
}
</style>
