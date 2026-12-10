<script lang="ts">
import { onMount } from 'svelte';
import {
  SESSION_BYTES,
  parseGameSessions,
  mergeGameSessions,
  loadGameSessions,
  importGameSessions,
  clearGameSessions,
  type GameSession,
} from '../../core/game-sessions';
let rows = $state<GameSession[]>([]);
let preview = $state<GameSession[]>([]);
let count = $state(0);
let busy = $state(true);
let note = $state('');
let revision = 0;
let limit = $state(20);
onMount(() => {
  void loadGameSessions()
    .then((value) => (rows = value))
    .catch(() => (note = 'Unable to load game sessions.'))
    .finally(() => (busy = false));
  return () => {
    revision++;
  };
});
async function choose(file?: File) {
  const version = ++revision;
  preview = [];
  count = 0;
  note = '';
  if (!file) return;
  try {
    if (file.size > SESSION_BYTES) throw new Error('File exceeds 2 MiB.');
    const parsed = parseGameSessions(await file.text());
    if (version !== revision) return;
    count = mergeGameSessions(rows, parsed).added;
    preview = parsed;
    note = parsed.length + ' valid sessions; ' + count + ' new.';
  } catch {
    if (version === revision) note = 'Invalid file, conflicting identity or local limit reached.';
  }
}
async function commit() {
  busy = true;
  revision++;
  try {
    const added = await importGameSessions(preview);
    rows = await loadGameSessions();
    preview = [];
    count = 0;
    note = added + ' new Playnite sessions imported.';
  } catch {
    note = 'Unable to import sessions. Existing data unchanged.';
  } finally {
    busy = false;
  }
}
async function clear() {
  if (
    !window.confirm(
      'Clear imported Playnite sessions? The original Playnite file and game snapshot stay unchanged.',
    )
  )
    return;
  busy = true;
  revision++;
  try {
    await clearGameSessions();
    rows = [];
    preview = [];
    count = 0;
    note = 'Imported sessions cleared.';
  } catch {
    note = 'Unable to clear sessions.';
  } finally {
    busy = false;
  }
}
</script>

<details class="card">
  <summary>Native Playnite session import · Windows pilot</summary>
  <p class="muted">
    The optional Playnite 10 script extension records SDK game-stop events after you enable capture.
    Import its JSONL file here. These are Playnite-reported session durations, not browser-observed
    sessions or inferred cumulative playtime.
  </p>
  <label class="field"
    >Playnite session JSONL <input
      type="file"
      accept=".jsonl,.ndjson"
      disabled={busy}
      onchange={(event) => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        void choose(file);
      }}
    /></label
  >
  {#if note}<p role="status">{note}</p>{/if}
  {#if preview.length}<p>{count} new of {preview.length} sessions</p>
    <button class="primary" disabled={busy || !count} onclick={commit}>Import game sessions</button
    >{/if}
  <p>{rows.length} imported sessions</p>
  {#each rows.slice(0, limit) as row (row.id)}<p>
      {row.title} · {Math.floor(row.seconds / 60)} min · stopped {new Date(
        row.stoppedAt * 1000,
      ).toLocaleString()}
    </p>{/each}
  {#if rows.length > limit}<button onclick={() => (limit += 20)}>Show more</button>{/if}
  {#if rows.length}<button class="danger" disabled={busy} onclick={clear}
      >Clear game sessions…</button
    >{/if}
</details>

<style>
p {
  overflow-wrap: anywhere;
}
</style>
