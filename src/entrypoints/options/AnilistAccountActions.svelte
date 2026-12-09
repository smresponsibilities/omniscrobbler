<script lang="ts">
import {
  inspectAccountAction,
  applyAccountAction,
  type AccountTarget,
  type AccountPreview,
  type AccountAction,
} from '../../core/anilist-account-actions';
let { target }: { target: AccountTarget } = $props();
let preview = $state<AccountPreview | null>(null);
let rating = $state<number | undefined>(0);
let favourite = $state(false);
let busy = $state(false);
let note = $state('');
async function inspect() {
  busy = true;
  preview = null;
  note = '';
  try {
    const result = await inspectAccountAction(target);
    preview = result;
    rating = (result.score ?? 0) / 10;
    favourite = result.favourite;
  } catch {
    note =
      'Unable to verify account and media. Connect AniList and grant its permissions in Accounts.';
  } finally {
    busy = false;
  }
}
async function apply(action: AccountAction) {
  if (
    !preview ||
    busy ||
    !window.confirm(
      'Apply this ' + action.kind + ' change to AniList account ' + preview.account + '?',
    )
  )
    return;
  busy = true;
  try {
    const result = await applyAccountAction(preview, action);
    note =
      result === 'uncertain'
        ? 'Outcome uncertain. Check AniList; this action will not be replayed.'
        : result === 'unchanged'
          ? 'Already set. No mutation sent.'
          : 'Provider value confirmed.';
  } catch (error) {
    note = error instanceof Error ? error.message : 'Unable to apply account action.';
  } finally {
    preview = null;
    busy = false;
  }
}
</script>

<details class="card">
  <summary>AniList account rating and favourite</summary>
  <p class="muted">
    Separate remote actions, never automatic uploads of local ratings. Review the authenticated
    account first. Ratings require an existing list entry; no progress or status is changed. A
    favourite toggle with uncertain outcome is blocked from replay.
  </p>
  <button disabled={busy} onclick={inspect}>Read current AniList values</button>
  {#if preview}
    <p>Account: {preview.account} · {target.kind} #{target.id}</p>
    {#if preview.entryId}
      <label class="field"
        >Provider rating (0 clears, 1–10 rates)<input
          type="number"
          min="0"
          max="10"
          step="1"
          bind:value={rating}
          disabled={busy}
        /></label
      >
      <button
        disabled={busy || rating === undefined || !Number.isInteger(rating)}
        onclick={() => rating !== undefined && apply({ kind: 'score', value: rating })}
        >Apply AniList rating</button
      >
    {:else}<p>No existing list entry. Rating is unavailable.</p>{/if}
    <label
      ><input type="checkbox" bind:checked={favourite} disabled={busy} /> AniList favourite</label
    >
    <button disabled={busy} onclick={() => apply({ kind: 'favourite', value: favourite })}
      >Apply AniList favourite</button
    >
  {/if}
  {#if note}<p role="status">{note}</p>{/if}
</details>
