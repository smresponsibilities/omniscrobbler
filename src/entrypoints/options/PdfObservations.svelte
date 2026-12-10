<script lang="ts">
import { onMount } from 'svelte';
import { onLocalChange } from '../../core/storage';
import {
  PDF_OBSERVATIONS_KEY,
  listPdfObservations,
  removePdfObservation,
  type PdfObservation,
} from '../../core/pdf-page-evidence';
let rows = $state<PdfObservation[]>([]);
let note = $state('');
let busy = $state(false);
let disposed = false;
async function refresh() {
  try {
    const result = await listPdfObservations();
    if (!disposed) rows = result;
  } catch {
    if (!disposed) note = 'Unable to load PDF observations.';
  }
}
onMount(() => {
  void refresh();
  const off = onLocalChange(
    () => void refresh(),
    (key) => key === PDF_OBSERVATIONS_KEY,
  );
  return () => {
    disposed = true;
    off();
  };
});
async function remove(id: string) {
  if (
    !window.confirm(
      'Remove this local page observation? Disable its custom connector to stop future capture.',
    )
  )
    return;
  busy = true;
  try {
    await removePdfObservation(id);
    await refresh();
  } catch {
    note = 'Unable to remove observation.';
  } finally {
    busy = false;
  }
}
</script>

<details class="card">
  <summary>Observed web PDF pages · pilot</summary>
  <p class="muted">
    Exact, explicitly configured web PDF viewer only. The currently visible page is observed in
    foreground; no PDF content, reading completion or provider scrobble. Native browser PDF viewers
    are unsupported.
  </p>
  {#if note}<p role="status">{note}</p>{/if}
  {#each rows as row (row.id)}<div class="stack">
      <strong>{row.title}</strong>
      <p>
        Page {row.page} / {row.pages} · {Math.floor(row.dwellMs / 1000)}s current-page observation · {new Date(
          row.at,
        ).toLocaleString()}
      </p>
      <button disabled={busy} onclick={() => remove(row.id)}>Remove page observation</button>
    </div>{/each}
  {#if !rows.length}<p>No local page observations.</p>{/if}
</details>
