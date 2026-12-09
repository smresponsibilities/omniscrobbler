<script lang="ts">
import { onMount } from 'svelte';
import { browser } from 'wxt/browser';
import { get, update } from '../../core/storage';
import { digestMode, type DigestMode } from '../../core/digest';

let mode = $state<DigestMode>('off');
let busy = $state(true);
let note = $state('');

onMount(async () => {
  try {
    mode = digestMode((await get('settings'))?.digestMode);
  } catch {
    note = 'Unable to load digest preferences.';
  } finally {
    busy = false;
  }
});

async function save() {
  busy = true;
  note = '';
  try {
    if (mode !== 'off') {
      // Native permission request occurs directly in a user gesture.
      const granted = await browser.permissions.request({ permissions: ['notifications'] });
      if (!granted) {
        note = 'Notification permission was not granted. Digest preference unchanged.';
        return;
      }
    }
    await update('settings', (settings) => ({ ...settings, digestMode: mode }));
    note = 'Digest preference saved.';
  } catch {
    note = 'Unable to save digest preferences.';
  } finally {
    busy = false;
  }
}
</script>

<section class="card">
  <h2>Activity digest</h2>
  <p class="muted">
    Optional browser notification with counts from the previous UTC calendar week or month. No
    titles or browsing URLs appear in the notification. Empty periods are skipped.
  </p>
  <label class="field">
    Frequency
    <select bind:value={mode} disabled={busy}>
      <option value="off">Off</option>
      <option value="weekly">Weekly</option>
      <option value="monthly">Monthly</option>
    </select>
  </label>
  <button class="primary" disabled={busy} onclick={save}>Save digest</button>
  {#if note}<p role="status">{note}</p>{/if}
</section>
