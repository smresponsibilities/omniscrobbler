<script lang="ts">
import type { DeviceCodeInfo } from '../../types';
import { appConfig } from '../../../app.config';
let { info, oncancel }: { info: DeviceCodeInfo | null; oncancel: () => void } = $props();
let copied = $state(false);
let copyError = $state(false);
async function copy() {
  if (!info) return;
  try {
    await navigator.clipboard.writeText(info.user_code);
    copied = true;
    copyError = false;
  } catch {
    copyError = true;
  }
}
</script>

<div role="status" aria-live="polite">
  {#if info}
    <p>Enter this code on Trakt: <strong>{info.user_code}</strong></p>
    <button onclick={copy}>{copied ? 'Copied' : 'Copy code'}</button>
    {#if copyError}<p>Copy the code manually.</p>{/if}
    <a href={info.verification_url} target="_blank" rel="noopener noreferrer"
      >Open Trakt verification</a
    >
  {:else}
    <p>
      {appConfig.clients.trakt.clientSecret && appConfig.clients.trakt.clientSecret !== 'REPLACE_ME'
        ? 'Requesting device code…'
        : 'Complete authorization in the Trakt sign-in window…'}
    </p>
  {/if}
  <button onclick={oncancel}>Cancel</button>
</div>
