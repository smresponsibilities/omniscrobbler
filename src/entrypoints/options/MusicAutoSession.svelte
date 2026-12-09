<script lang="ts">
import { onDestroy } from 'svelte';
import { musicAutoSession } from '../../core/music-auto-session';
import { listObservedListens } from '../../core/music-capture';
import type { ListenReceipt } from '../../core/listenbrainz-delivery';

let {
  account,
  disabled,
  receipts,
  send,
  onactive,
}: {
  account: string;
  disabled: boolean;
  receipts: () => Promise<ListenReceipt[]>;
  send: (id: string, signal: AbortSignal) => Promise<ListenReceipt['outcome']>;
  onactive: (active: boolean) => void;
} = $props();

let active = $state(false);
let message = $state('');
let controller: ReturnType<typeof musicAutoSession> | undefined;
let timer: ReturnType<typeof setInterval> | undefined;

function cleanup() {
  if (timer !== undefined) clearInterval(timer);
  timer = undefined;
  controller = undefined;
}
function stop() {
  controller?.stop();
  cleanup();
}
function start() {
  if (active || disabled || !account) return;
  if (
    !window.confirm(
      'Automatically send new qualified listens to ' +
        account +
        ' while this Journal view remains open? Existing listens are excluded.',
    )
  )
    return;
  active = true;
  onactive(true);
  message = 'Automatic delivery active for ' + account + '.';
  controller = musicAutoSession({
    listens: listObservedListens,
    receipts,
    send,
    status: (running, note) => {
      active = running;
      message = note;
      if (!running) {
        cleanup();
        onactive(false);
      }
    },
  });
  timer = setInterval(() => void controller?.tick(), 15000);
}
onDestroy(stop);
</script>

<p class="muted">
  Optional automatic session: new qualified listens only, at most one request attempt per 15
  seconds, up to eight hours or 100 attempts. Closing this view or an uncertain/rejected result
  stops delivery. An already dispatched request cannot be recalled.
</p>
{#if active}
  <button class="danger" onclick={stop}>Stop automatic delivery</button>
{:else}
  <button disabled={disabled || !account} onclick={start}>Start automatic delivery</button>
{/if}
{#if message}<p role="status">{message}</p>{/if}
