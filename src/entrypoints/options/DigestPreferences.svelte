<script lang="ts">
import { onMount } from 'svelte';
import { browser } from 'wxt/browser';
import { get, update } from '../../core/storage';
import { digestMode, type DigestMode } from '../../core/digest';

let mode = $state<DigestMode>('off');
let reminders = $state(false);
let busy = $state(true);
let note = $state('');
let error = $state('');
let ready = $state(false);

onMount(async () => {
  try {
    const settings = await get('settings');
    mode = digestMode(settings?.digestMode);
    reminders = settings?.libraryReminders === true;
    ready = true;
  } catch {
    error = 'Unable to load digest preferences. Reload before editing.';
  } finally {
    busy = false;
  }
});

async function save() {
  if (!ready || busy) return;
  busy = true;
  note = '';
  error = '';
  try {
    if (mode !== 'off' || reminders) {
      // Native permission request occurs directly in a user gesture.
      const granted = await browser.permissions.request({ permissions: ['notifications'] });
      if (!granted) {
        error = 'Notification permission was not granted. Digest preference unchanged.';
        return;
      }
    }
    await update('settings', (settings) => ({
      ...settings,
      digestMode: mode,
      libraryReminders: reminders,
    }));
    note = 'Digest preference saved.';
  } catch {
    error = 'Unable to save digest preferences.';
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
    <select bind:value={mode} disabled={busy || !ready}>
      <option value="off">Off</option>
      <option value="weekly">Weekly</option>
      <option value="monthly">Monthly</option>
    </select>
  </label>
  <label
    ><input type="checkbox" bind:checked={reminders} disabled={busy || !ready} /> Notify on chosen Library
    reminder dates</label
  >
  <p class="muted">
    One count-only alert on the chosen local calendar day while the browser is running. No
    background provider polling.
  </p>
  <button class="primary" disabled={busy || !ready} onclick={save}
    >Save notification schedule</button
  >
  {#if error}<p role="alert">{error}</p>{/if}
  {#if note}<p role="status">{note}</p>{/if}
</section>
