<script lang="ts">
import { onDestroy } from 'svelte';
import { customListenBrainzEndpoint } from '../../backends/listenbrainz-custom';
import { browser } from 'wxt/browser';
import { requestDataConsent } from '../../core/data-consent';
import {
  listMalojaReceipts,
  malojaEndpoint,
  sendReviewedMalojaListen,
  type MalojaReceipt,
  type ReviewedMusicProvider,
} from '../../core/maloja-delivery';
import type { ObservedListen } from '../../core/music-observation';

let { rows }: { rows: readonly ObservedListen[] } = $props();
let provider = $state<ReviewedMusicProvider>('maloja');
let review = $state.raw<{ server: string; row: ObservedListen; provider: ReviewedMusicProvider }>();
let receipts = $state<MalojaReceipt[]>([]);
let selected = $state('');
let query = $state('');
const recent = $derived(
  rows
    .filter((row) =>
      (row.artist + ' ' + row.title).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
    )
    .slice(0, 50),
);
const outcomeById = $derived(new Map(receipts.map((r) => [r.id, r.outcome])));
let server = $state('');
let key = $state('');
let message = $state('');
let busy = $state(false);
let opened = $state(false);
let controller: AbortController | undefined;
let disposed = false;

onDestroy(() => {
  disposed = true;
  controller?.abort();
  key = '';
  review = undefined;
});

function reset() {
  controller?.abort();
  key = '';
  review = undefined;
  message = '';
}
async function refresh() {
  try {
    const current = provider;
    const next = await listMalojaReceipts(current);
    if (!disposed && opened && provider === current) receipts = next;
  } catch {
    if (!disposed && opened) message = 'Could not read Maloja delivery outcomes.';
  }
}
function inspect() {
  try {
    const endpoint =
      provider === 'maloja'
        ? malojaEndpoint(server).base
        : customListenBrainzEndpoint(server, provider).apiRoot;
    const row = rows.find((item) => item.id === selected);
    if (!row) throw new Error('Choose a locally observed music listen.');
    review = { server: endpoint, row: { ...row }, provider };
    message = '';
  } catch (error) {
    message = (error as Error).message;
  }
}
async function allowServer() {
  if (!review) return;
  const current = review;
  const permission =
    current.provider === 'maloja'
      ? malojaEndpoint(current.server).permission
      : customListenBrainzEndpoint(current.server, current.provider).permission;
  const access = await browser.permissions.request({ origins: [permission] }).catch(() => false);
  if (!disposed && opened)
    message = access ? 'Server access granted. Nothing was sent.' : 'Server access not granted.';
}
async function allowData() {
  const access = await requestDataConsent('tracker');
  if (!disposed && opened)
    message = access
      ? 'Data permission allowed. Nothing was sent.'
      : 'Data permission not granted.';
}
async function send() {
  if (!review || busy || !opened) return;
  const current = review;
  const token = key;
  key = '';
  busy = true;
  message = '';
  const session = new AbortController();
  controller = session;
  try {
    const outcome = await sendReviewedMalojaListen(
      current,
      token,
      session.signal,
      () => !disposed && opened && review === current && selected === current.row.id,
      current.provider,
    );
    if (disposed || !opened || review !== current) return;
    review = undefined;
    message =
      outcome === 'accepted'
        ? current.provider === 'maloja'
          ? 'Maloja accepted the listen.'
          : 'The ListenBrainz-compatible server accepted the listen.'
        : outcome === 'rejected'
          ? current.provider === 'maloja'
            ? 'Maloja rejected the request. Check the server and API key.'
            : 'The server rejected the request. Check the server and API token.'
          : 'Delivery could not be confirmed. Check the server before doing anything else.';
  } catch (error) {
    if (!disposed && opened && !session.signal.aborted)
      message = error instanceof Error ? error.message : 'This listen was not submitted.';
  } finally {
    if (controller === session) controller = undefined;
    if (!disposed) {
      busy = false;
      if (opened) void refresh();
    }
  }
}
</script>

<details
  class="maloja-disclosure"
  ontoggle={(event) => {
    opened = event.currentTarget.open;
    if (opened) void refresh();
    else {
      key = '';
      reset();
    }
  }}
>
  <summary>Maloja · one-listen delivery</summary>
  <p class="muted">
    Send one reviewed local music listen to your own server. Nothing runs automatically. The API key
    is not saved. Use HTTPS away from this device; HTTP is limited to 127.0.0.1.
  </p>
  <label>
    Self-hosted destination
    <select
      value={provider}
      disabled={busy}
      onchange={(event) => {
        const next = event.currentTarget.value;
        if (next !== 'maloja' && next !== 'koito' && next !== 'custom') return;
        provider = next;
        server = '';
        selected = '';
        receipts = [];
        reset();
        void refresh();
      }}
    >
      <option value="maloja">Maloja</option>
      <option value="koito">Koito</option>
      <option value="custom">Custom ListenBrainz-compatible server</option>
    </select>
  </label>
  <label>
    {provider === 'maloja' ? 'Maloja server origin' : 'ListenBrainz-compatible server URL'}
    <input
      type="url"
      placeholder="https://music.example.com"
      value={server}
      oninput={(event) => {
        server = event.currentTarget.value;
        key = '';
        reset();
      }}
      disabled={busy}
    />
  </label>
  <label>
    Filter observed music
    <input
      type="search"
      value={query}
      disabled={busy}
      oninput={(event) => {
        query = event.currentTarget.value;
        selected = '';
        key = '';
        reset();
      }}
    />
  </label>
  <p class="muted">Showing up to 50 matching listens.</p>
  <label>
    Locally observed music listen
    <select
      value={selected}
      onchange={(event) => {
        selected = event.currentTarget.value;
        reset();
      }}
      disabled={busy}
    >
      <option value="">Choose a listen</option>
      {#each recent as row (row.id)}
        <option value={row.id} disabled={outcomeById.has(row.id)}
          >{row.artist} — {row.title}
          {outcomeById.get(row.id) ?? ''}</option
        >
      {/each}
    </select>
  </label>
  <button class="ghost" disabled={busy || !selected} onclick={inspect}>Review this listen</button>
  {#if review}
    <p>
      {review.row.artist} — {review.row.title} · {new Date(review.row.listenedAt).toLocaleString()}
    </p>
    <p>
      Destination: {review.server}. The browser grants access to that host; this sends only to the
      reviewed server and port.
    </p>
    <button class="ghost" disabled={busy} onclick={allowServer}
      >Allow browser access to this host</button
    >
    {#if import.meta.env.BROWSER === 'firefox'}
      <button class="ghost" disabled={busy} onclick={allowData}
        >Allow tracker data permission</button
      >
    {/if}
    <label
      >{provider === 'maloja' ? 'Maloja API key' : 'ListenBrainz-compatible API token'}
      <input type="password" bind:value={key} autocomplete="off" disabled={busy} /></label
    >
    <button class="primary" disabled={busy || !key.trim()} onclick={send}
      >Send this listen once</button
    >
    <button
      class="ghost"
      onclick={() => {
        key = '';
        reset();
      }}>Discard review</button
    >
  {/if}
  {#if message}<p role="status">{message}</p>{/if}
</details>

<style>
.maloja-disclosure > summary {
  cursor: pointer;
}
</style>
