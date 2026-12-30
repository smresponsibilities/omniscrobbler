<script lang="ts">
/**
 * Preferences consolidates the low-frequency settings that used to be top-level tabs:
 * cleanup rules, thresholds and blocklist (Rules.svelte), the optional AI tie-breaker
 * (Ai.svelte, kept inside <details> so it is never promoted in navigation), and backup
 * with the debug log controls (Backup.svelte).
 */
import { onMount } from 'svelte';
import { get, update } from '../../core/storage';
import { webArtwork } from '../../ui/site-art';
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
import {
  applyPalette,
  colorPalette,
  themeMode,
  type ColorPalette,
  type ThemeMode,
} from '../../ui/appearance';

let appearance = $state<ThemeMode>('system');
let palette = $state<ColorPalette>('plum');
let artwork = $state(false);

/** Preview colours are fixed per palette, so each card shows its palette whatever is active. */
const PALETTES: ReadonlyArray<{
  id: ColorPalette;
  label: string;
  blurb: string;
  colors: [string, string, string];
}> = [
  {
    id: 'plum',
    label: 'Midnight Plum',
    blurb: 'Rose on plum-grey',
    colors: ['#121015', '#241e26', '#f0a6ba'],
  },
  {
    id: 'aurora',
    label: 'Aurora Graphite',
    blurb: 'Teal on graphite',
    colors: ['#0f1215', '#1d2329', '#5fe0c8'],
  },
  {
    id: 'ember',
    label: 'Ember Ink',
    blurb: 'Amber on charcoal',
    colors: ['#141210', '#25211d', '#f5a845'],
  },
];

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
    palette = colorPalette(settings);
    artwork = webArtwork(settings);
    ready = true;
  } catch {
    error = 'Could not load notification preferences. Reload before editing.';
  } finally {
    loading = false;
  }
});

/** A palette applies and saves on selection, so the choice is visible the moment it is made. */
async function choosePalette(next: ColorPalette) {
  if (!ready || saving) return;
  const previous = palette;
  palette = next;
  applyPalette(document.documentElement, next);
  saving = true;
  notice = '';
  error = '';
  try {
    await update('settings', (current) => ({ ...current, colorPalette: next }));
    notice = 'Palette saved.';
  } catch {
    palette = previous;
    applyPalette(document.documentElement, previous);
    error = 'Could not save the palette. Try again.';
  } finally {
    saving = false;
  }
}

/** Remote artwork is opt-in: off until this box is ticked, and it says where images come from. */
async function chooseArtwork(next: boolean) {
  if (!ready || saving) return;
  artwork = next;
  saving = true;
  notice = '';
  error = '';
  try {
    await update('settings', (current) => ({ ...current, webArtwork: next }));
    notice = next ? 'Thumbnails and site icons on.' : 'Thumbnails and site icons off.';
  } catch {
    artwork = !next;
    error = 'Could not save the artwork choice. Try again.';
  } finally {
    saving = false;
  }
}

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
  <div class="palettes" role="radiogroup" aria-label="Colour palette">
    {#each PALETTES as option (option.id)}
      <label class="palette" class:chosen={palette === option.id}>
        <input
          type="radio"
          name="color-palette"
          value={option.id}
          checked={palette === option.id}
          disabled={loading || !ready || saving}
          onchange={() => choosePalette(option.id)}
        />
        <span
          class="preview"
          aria-hidden="true"
          style="background: {option.colors[0]}; --card: {option.colors[1]}; --dot: {option
            .colors[2]};"
        >
          <span class="preview-card"></span>
          <span class="preview-dot"></span>
        </span>
        <span class="palette-name">{option.label}</span>
        <span class="muted">{option.blurb}</span>
      </label>
    {/each}
  </div>
  <label class="artwork">
    <input
      type="checkbox"
      name="web-artwork"
      checked={artwork}
      disabled={loading || !ready || saving}
      onchange={(event) => chooseArtwork(event.currentTarget.checked)}
    />
    <span>
      <strong>Show video thumbnails and site icons</strong>
      <span class="muted">
        Off by default. When on, History and your tracked sites load video stills from i.ytimg.com
        (YouTube's image server) and site icons from each site's own address. YouTube, Netflix,
        Twitch and Spotify icons are built in and never load.
      </span>
    </span>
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
.artwork {
  display: flex;
  align-items: flex-start;
  gap: 0.6rem;
  margin: 0.9rem 0;
  padding: 0.7rem 0.85rem;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--surface-2);
  cursor: pointer;
}
.artwork input {
  margin-top: 0.2rem;
  accent-color: var(--accent);
}
.artwork > span {
  display: flex;
  flex-direction: column;
  gap: 0.2rem;
}
.palettes {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(10rem, 1fr));
  gap: 0.6rem;
  margin: 0.8rem 0;
}

.palette {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 0.2rem;
  padding: 0.5rem;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--surface-2);
  cursor: pointer;
  transition:
    border-color 120ms ease,
    transform 120ms ease;
}

.palette:hover {
  transform: translateY(-1px);
}

.palette.chosen {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--accent-soft);
}

.palette input {
  position: absolute;
  opacity: 0;
  width: 1px;
  height: 1px;
}

.palette:has(input:focus-visible) {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.preview {
  position: relative;
  display: block;
  height: 3.2rem;
  border-radius: var(--radius-sm);
  overflow: hidden;
  margin-bottom: 0.3rem;
}

.preview-card {
  position: absolute;
  inset: 0.55rem 2.6rem 0.55rem 0.55rem;
  border-radius: 6px;
  background: var(--card);
}

.preview-dot {
  position: absolute;
  top: 50%;
  right: 0.8rem;
  width: 1.2rem;
  height: 1.2rem;
  margin-top: -0.6rem;
  border-radius: 50%;
  background: var(--dot);
  box-shadow: 0 0 12px var(--dot);
}

.palette-name {
  font-weight: 600;
  font-size: 0.85rem;
}

@media (forced-colors: active) {
  .palette input {
    position: static;
    opacity: 1;
    width: auto;
    height: auto;
  }

  .palette.chosen {
    border: 2px solid Highlight;
  }
}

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
