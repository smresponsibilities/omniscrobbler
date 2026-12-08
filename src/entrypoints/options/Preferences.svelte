<script lang="ts">
/**
 * Preferences consolidates the low-frequency settings that used to be top-level tabs:
 * cleanup rules, thresholds and blocklist (Rules.svelte), the optional AI tie-breaker
 * (Ai.svelte, kept inside <details> so it is never promoted in navigation), and backup
 * with the debug log controls (Backup.svelte).
 */
import Ai from './Ai.svelte';
import Backup from './Backup.svelte';
import Rules from './Rules.svelte';
import EncryptedHistory from './EncryptedHistory.svelte';
import SavedMatches from './SavedMatches.svelte';
</script>

<Rules />

<SavedMatches />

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
