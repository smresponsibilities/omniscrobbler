<script lang="ts">
import { onDestroy, onMount } from 'svelte';
import { browser } from 'wxt/browser';
import {
  requireAutomaticMusicAccess,
  withForegroundMusic,
  type MusicProvider,
} from '../../core/music-background';
import { musicAutoSession } from '../../core/music-auto-session';
import { listObservedListens } from '../../core/music-capture';
import type { ListenReceipt } from '../../core/listenbrainz-delivery';

let {
  provider,
  account,
  disabled,
  receipts,
  send,
  onactive,
}: {
  provider: MusicProvider;
  account: string;
  disabled: boolean;
  receipts: () => Promise<ListenReceipt[]>;
  send: (
    id: string,
    signal: AbortSignal,
    guard: () => Promise<void>,
  ) => Promise<ListenReceipt['outcome']>;
  onactive: (active: boolean) => void;
} = $props();

let active = $state(false);
let starting = $state(false);
let disposed = false;
let revoked = false;
let message = $state('');
let controller: ReturnType<typeof musicAutoSession> | undefined;
let timer: ReturnType<typeof setInterval> | undefined;
let running: Promise<void> | undefined;
let release: (() => void) | undefined;

function cleanup() {
  if (timer !== undefined) clearInterval(timer);
  timer = undefined;
  controller = undefined;
  const finish = release;
  release = undefined;
  if (finish) void (running ?? Promise.resolve()).then(finish, finish);
}
function stop() {
  controller?.stop();
  cleanup();
}
async function start() {
  if (active || starting || disabled || !account) return;
  if (
    !window.confirm(
      'Automatically send new qualified listens to ' +
        account +
        ' while this Journal view remains open? Existing listens are excluded.',
    )
  )
    return;
  const expected = account;
  starting = true;
  revoked = false;
  onactive(true);
  try {
    await withForegroundMusic(provider, async () => {
      await requireAutomaticMusicAccess(provider);
      if (disposed || revoked || disabled || account !== expected) return;
      await new Promise<void>((resolve) => {
        release = resolve;
        active = true;
        message = 'Automatic delivery active for ' + expected + '.';
        controller = musicAutoSession({
          listens: listObservedListens,
          receipts,
          canContinue: async () => {
            if (revoked || account !== expected) throw new Error('Music authorization ended.');
            await requireAutomaticMusicAccess(provider);
          },
          send,
          status: (enabled, note) => {
            active = enabled;
            message = note;
            if (!enabled) cleanup();
          },
        });
        timer = setInterval(() => {
          if (!controller || running) return;
          const task = controller.tick();
          running = task;
          void task.then(
            () => {
              if (running === task) running = undefined;
            },
            () => {
              if (running === task) running = undefined;
              stop();
            },
          );
        }, 15000);
      });
    });
  } catch {
    if (!disposed) message = 'Another delivery mode is active or music permission is missing.';
  } finally {
    starting = false;
    if (!disposed) onactive(false);
  }
}
onMount(() => {
  const revoke = () => {
    if (!starting) return;
    revoked = true;
    controller?.stop('Automatic delivery stopped after permission or capture changes.');
  };
  const changed = (changes: Record<string, unknown>, area: string) => {
    if (area !== 'local' || !changes.settings) return;
    const settings = changes.settings as {
      oldValue?: { musicCapture?: unknown };
      newValue?: { musicCapture?: unknown };
    };
    if (settings.oldValue?.musicCapture === true && settings.newValue?.musicCapture !== true)
      revoke();
  };
  browser.permissions.onRemoved.addListener(revoke);
  browser.storage.onChanged.addListener(changed);
  return () => {
    browser.permissions.onRemoved.removeListener(revoke);
    browser.storage.onChanged.removeListener(changed);
  };
});
onDestroy(() => {
  disposed = true;
  stop();
});
</script>

<p class="muted">
  Optional automatic session: new qualified listens only, at most one request attempt per 15
  seconds, up to eight hours or 100 attempts. Closing this view or an uncertain/rejected result
  stops delivery. An already dispatched request cannot be recalled.
</p>
{#if active}
  <button class="danger" onclick={stop}>Stop automatic delivery</button>
{:else}
  <button disabled={disabled || starting || !account} onclick={start}
    >Start automatic delivery</button
  >
{/if}
{#if message}<p role="status">{message}</p>{/if}
