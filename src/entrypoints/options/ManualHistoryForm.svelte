<script lang="ts">
import { onMount } from 'svelte';
import type { MediaKind, ScrobbleEvent } from '../../types';
import {
  localCompletionDay,
  manualHistoryBasis,
  newManualHistoryId,
} from '../../core/manual-history-record';
import { saveManualHistory } from '../../core/manual-history';
import { kindLabel } from '../../ui/format';

let {
  entry,
  onDone,
  onCancel,
}: {
  entry?: ScrobbleEvent;
  onDone: () => void;
  onCancel: () => void;
} = $props();
const kinds: MediaKind[] = ['movie', 'show', 'anime', 'manga', 'novel'];
const today = localCompletionDay();
let title = $state('');
let kind = $state<MediaKind>('movie');
let date = $state(today);
let season = $state('');
let episode = $state('');
let chapter = $state('');
let titleInput = $state<HTMLInputElement>();
let submitting = $state(false);
let error = $state('');
let id: string;
let basis: string | undefined;

export function focusEditor() {
  titleInput?.focus();
}

onMount(() => {
  id = entry?.id ?? newManualHistoryId();
  if (entry) {
    title = entry.state.rawTitle;
    kind = entry.state.kind;
    date = entry.manualDate ?? today;
    season = String(entry.state.season ?? '');
    episode = String(entry.state.episode ?? '');
    chapter = String(entry.state.chapter ?? '');
    basis = manualHistoryBasis(entry);
  }
  focusEditor();
});

async function save(event: SubmitEvent) {
  event.preventDefault();
  if (!id || submitting) return;
  submitting = true;
  error = '';
  try {
    const result = await saveManualHistory(
      { title, kind, date, season, episode, chapter },
      {
        id,
        expectedBasis: basis,
      },
    );
    if (result.status === 'changed') {
      error = 'This entry changed or was deleted. Close the form and reopen it from History.';
      return;
    }
    onDone();
  } catch (cause) {
    error = cause instanceof Error ? cause.message : 'Unable to save this entry.';
  } finally {
    submitting = false;
  }
}
</script>

<form
  id="manual-history-editor"
  class="manual-entry"
  aria-label={entry ? 'Edit manual History entry' : 'Add manual History entry'}
  onsubmit={save}
>
  <h3>{entry ? 'Edit manual entry' : 'Add a completed item'}</h3>
  <p class="muted">
    Saved on this device. Included in local backups, never added to a delivery queue or synced.
  </p>
  <div class="manual-fields">
    <label class="manual-title">
      Title
      <input
        aria-label="Manual title"
        bind:this={titleInput}
        bind:value={title}
        required
        maxlength="500"
      />
    </label>
    <label>
      Media type
      <select aria-label="Manual media type" bind:value={kind}>
        {#each kinds as value (value)}<option {value}>{kindLabel(value)}</option>{/each}
      </select>
    </label>
    <label>
      Completion date
      <input
        aria-label="Manual completion date"
        type="date"
        bind:value={date}
        required
        min="1970-01-01"
        max={today}
      />
    </label>
    {#if kind === 'show' || kind === 'anime'}
      <label>
        Season (optional)
        <input aria-label="Manual season" bind:value={season} inputmode="numeric" maxlength="6" />
      </label>
      <label>
        Episode (optional)
        <input
          aria-label="Manual episode"
          bind:value={episode}
          inputmode="decimal"
          maxlength="10"
        />
      </label>
    {:else if kind === 'manga' || kind === 'novel'}
      <label>
        Chapter (optional)
        <input
          aria-label="Manual chapter"
          bind:value={chapter}
          inputmode="decimal"
          maxlength="10"
        />
      </label>
    {/if}
  </div>
  {#if error}<p role="alert" class="alert">{error}</p>{/if}
  <div class="manual-actions">
    <button class="primary" disabled={submitting} type="submit">Save manual entry</button>
    <button class="ghost" disabled={submitting} type="button" onclick={onCancel}>Cancel</button>
  </div>
</form>

<style>
.manual-entry {
  margin: 0.65rem 0;
  padding: 0.7rem;
  border: 1px solid var(--border);
  border-radius: 8px;
}
h3,
p {
  margin: 0.2rem 0 0.5rem;
}
.manual-fields {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 13rem), 1fr));
  gap: 0.55rem;
}
.manual-title {
  grid-column: 1 / -1;
}
.manual-fields label {
  display: grid;
  gap: 0.22rem;
  min-width: 0;
}
input,
select {
  width: 100%;
  min-width: 0;
}
.manual-actions {
  display: flex;
  gap: 0.5rem;
  flex-wrap: wrap;
  margin-top: 0.65rem;
}
</style>
