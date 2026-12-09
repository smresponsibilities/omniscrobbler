<script lang="ts">
/**
 * Preferences consolidates the low-frequency settings that used to be top-level tabs:
 * cleanup rules, thresholds and blocklist (Rules.svelte), the optional AI tie-breaker
 * (Ai.svelte, kept inside <details> so it is never promoted in navigation), and backup
 * with the debug log controls (Backup.svelte).
 */
import { onMount } from 'svelte';
import { get, update } from '../../core/storage';
import { notificationModeFromSettings, type NotificationMode } from '../../core/notification-mode';
import Ai from './Ai.svelte';
import Backup from './Backup.svelte';
import Rules from './Rules.svelte';
import EncryptedHistory from './EncryptedHistory.svelte';
import SavedMatches from './SavedMatches.svelte';
import EpisodeRules from './EpisodeRules.svelte';

let notificationMode = $state<NotificationMode>('all');
let loading = $state(true);
let saving = $state(false);
let notice = $state('');

onMount(async () => {
  try {
    notificationMode = notificationModeFromSettings(await get('settings'));
  } catch {
    notice = 'Could not load notification preferences.';
  } finally {
    loading = false;
  }
});

async function saveNotifications() {
  saving = true;
  notice = '';
  try {
    await update('settings', (current) => ({ ...current, notificationMode }));
    notice = 'Saved. Applies to new notifications in open tabs.';
  } catch {
    notice = 'Could not save notification preferences. Try again.';
  } finally {
    saving = false;
  }
}
</script>

<section class="card">
  <h2>Page notifications</h2>
  <p class="muted">
    Choose which notices appear on the page. Tracking and connected-service delivery are unchanged.
  </p>
  <label class="field">
    Show
    <select bind:value={notificationMode} disabled={loading || saving}>
      <option value="all">Tracking and completion</option>
      <option value="completion-only">Completion only</option>
    </select>
  </label>
  <p class="muted">Completion notices retain the cancellation window in both modes.</p>
  <button class="primary" disabled={loading || saving} onclick={saveNotifications}>
    Save notifications
  </button>
  {#if notice}<p role="status">{notice}</p>{/if}
</section>

<Rules />

<SavedMatches />

<EpisodeRules />

<details class="card ai-fold">
  <summary>AI tie-breaker</summary>
  <Ai />
</details>

<Backup />

<details class="card ai-fold">
  <summary>Encrypted history sync</summary>
  <EncryptedHistory />
</details>

<style>
.ai-fold {
  padding: 0;
  overflow: hidden;
}

.ai-fold summary {
  cursor: pointer;
  font-weight: 600;
  padding: 0.75rem;
}

.ai-fold :global(.card) {
  border: none;
  border-top: 1px solid var(--border);
  border-radius: 0;
  box-shadow: none;
}
</style>
