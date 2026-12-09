<script lang="ts">
import { onMount } from 'svelte';
import { browser } from 'wxt/browser';
import {
  BACKGROUND_MUSIC_KEY,
  backgroundMusicStatus,
  startBackgroundMusic,
  stopBackgroundMusic,
  type MusicAuthorization,
  type MusicProvider,
} from '../../core/music-background';
let {
  provider,
  authorization,
  disabled,
  onactive,
}: {
  provider: MusicProvider;
  authorization: () => MusicAuthorization | undefined;
  disabled: boolean;
  onactive: (active: boolean) => void;
} = $props();
let current = $state<Awaited<ReturnType<typeof backgroundMusicStatus>>>();
let busy = $state(true);
let note = $state('');
let disposed = false;
async function refresh() {
  try {
    const value = await backgroundMusicStatus(provider);
    if (!disposed) {
      current = value;
      onactive(!!value);
    }
  } catch {
    if (!disposed) note = 'Background authorization unavailable in this browser.';
  } finally {
    if (!disposed) busy = false;
  }
}
onMount(() => {
  void refresh();
  const change = (changes: Record<string, unknown>, area: string) => {
    const key = BACKGROUND_MUSIC_KEY + ':' + provider;
    if (area === 'session' && (changes[key] || changes[key + ':stop'])) void refresh();
  };
  browser.storage.onChanged.addListener(change);
  return () => {
    disposed = true;
    browser.storage.onChanged.removeListener(change);
  };
});
async function start() {
  const auth = authorization();
  if (
    !auth ||
    busy ||
    disabled ||
    current ||
    !window.confirm(
      'Allow new qualified listens to be sent to ' +
        auth.account +
        ' in the background for up to eight hours, even after closing Journal?',
    )
  )
    return;
  busy = true;
  try {
    await startBackgroundMusic(auth);
    note = 'Background session authorized.';
    await refresh();
  } catch {
    note = 'Unable to authorize background session.';
    busy = false;
  }
}
async function stop() {
  busy = true;
  try {
    await stopBackgroundMusic(provider);
    note = 'Authorization removed. An already dispatched request cannot be recalled.';
    await refresh();
  } catch {
    note = 'Unable to stop; close the browser to clear session credentials.';
    busy = false;
  }
}
</script>

<p class="muted">
  Separate background session: credentials are held in trusted browser-session memory, not
  persistent local storage. Checks run on the existing five-minute alarm. Stops after eight hours,
  100 attempts, browser restart, interruption or uncertainty.
</p>
{#if current}
  {#if current.stopping}
    <p>Background authorization is stopping. Finish clearing it before starting another mode.</p>
  {:else}
    <p>Background authorization: {current.account} · {current.attempts} attempt(s)</p>
  {/if}
  <button class="danger" disabled={busy} onclick={stop}>Stop background delivery</button>
{:else}
  <button disabled={busy || disabled || !authorization()} onclick={start}
    >Authorize background delivery</button
  >
{/if}
{#if note}<p role="status">{note}</p>{/if}
