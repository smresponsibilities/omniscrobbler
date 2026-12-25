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
import ImportRetention from './ImportRetention.svelte';
import LocalHistoryRetention from './LocalHistoryRetention.svelte';
import Rules from './Rules.svelte';
import EncryptedHistory from './EncryptedHistory.svelte';
import SavedMatches from './SavedMatches.svelte';
import EpisodeRules from './EpisodeRules.svelte';
import DigestPreferences from './DigestPreferences.svelte';
import { themeMode, type ThemeMode } from '../../ui/appearance';

let appearance = $state<ThemeMode>('system');

let notificationMode = $state<NotificationMode>('all');
let loading = $state(true);
let saving = $state(false);
let notice = $state('');
let error = $state('');
let ready = $state(false);

onMount(async () => {
  try {
    const settings = await get('settings');
    notificationMode = notificationModeFromSettings(settings);
    appearance = themeMode(settings);
    ready = true;
  } catch {
    error = 'Could not load notification preferences. Reload before editing.';
  } finally {
    loading = false;
  }
});

async function saveNotifications() {
  if (!ready || saving) return;
  saving = true;
  notice = '';
  error = '';
  try {
    await update('settings', (current) => ({
      ...current,
      notificationMode,
      themeMode: appearance,
    }));
    notice = 'Saved. Appearance and new notification preferences updated.';
  } catch {
    error = 'Could not save notification preferences. Try again.';
  } finally {
    saving = false;
  }
}
</script>

<section class="card">
  <h2>Appearance and page notifications</h2>
  <label class="field">
    Extension theme
    <select bind:value={appearance} disabled={loading || !ready || saving}>
      <option value="system">Follow system</option>
      <option value="light">Light</option>
      <option value="dark">Dark</option>
    </select>
  </label>
  <p class="muted">
    Choose which notices appear on the page. Tracking and connected-service delivery are unchanged.
  </p>
  <label class="field">
    Show
    <select bind:value={notificationMode} disabled={loading || !ready || saving}>
      <option value="all">Tracking and completion</option>
      <option value="completion-only">Completion only</option>
    </select>
  </label>
  <p class="muted">Completion notices retain the cancellation window in both modes.</p>
  <button class="primary" disabled={loading || !ready || saving} onclick={saveNotifications}>
    Save preferences
  </button>
  {#if error}<p role="alert">{error}</p>{/if}
  {#if notice}<p role="status">{notice}</p>{/if}
</section>

<DigestPreferences />

<Rules />

<SavedMatches />

<EpisodeRules />

<details class="card ai-fold">
  <summary>AI tie-breaker</summary>
  <Ai />
</details>

<LocalHistoryRetention />

<ImportRetention />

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
