<script lang="ts">
import { onDestroy } from 'svelte';
import { exportStore, type BackupFileReview } from '../../core/backup';
import {
  MAX_VAULT_FILE_BYTES,
  previewPortableVault,
  sealPortableVault,
} from '../../core/portable-vault';
let passphrase = $state('');
let file = $state.raw<File>();
let review = $state.raw<BackupFileReview>();
let note = $state('');
let error = $state('');
let busy = $state(false);
let active = false;
let generation = 0;
let expiry: ReturnType<typeof setTimeout> | undefined;

function forget() {
  if (expiry !== undefined) clearTimeout(expiry);
  expiry = undefined;
  review = undefined;
}
function reset() {
  generation++;
  passphrase = '';
  forget();
}
onDestroy(() => {
  active = false;
  reset();
});
function select(event: Event & { currentTarget: HTMLInputElement }) {
  reset();
  note = '';
  error = '';
  const chosen = event.currentTarget.files?.[0];
  if (chosen && chosen.size > MAX_VAULT_FILE_BYTES) {
    error = 'The vault file exceeds its size limit.';
    file = undefined;
    event.currentTarget.value = '';
  } else file = chosen;
}
async function prepare(operation: 'unlock' | 'export') {
  if (!active || busy) return;
  const selected = file;
  if (operation === 'unlock' && !selected) return;
  const phrase = passphrase;
  reset();
  const ticket = generation;
  const current = () => active && generation === ticket;
  busy = true;
  error = '';
  note = '';
  try {
    if (operation === 'export') {
      const content = await sealPortableVault(phrase, await exportStore());
      if (!current()) return;
      const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }));
      try {
        const link = document.createElement('a');
        link.href = url;
        link.download = 'omniscrobbler-history-vault.json';
        link.click();
      } finally {
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      note = 'Vault downloaded locally. Keep your passphrase separately.';
    } else if (selected) {
      const preview = await previewPortableVault(phrase, selected);
      if (!current()) return;
      review = preview;
      expiry = setTimeout(() => {
        if (current()) {
          forget();
          note = 'Vault preview expired. Unlock it again to continue.';
        }
      }, 60_000);
    }
  } catch {
    if (current())
      error =
        operation === 'unlock'
          ? 'Could not open the vault. Check the file and passphrase.'
          : 'Could not create the vault. Check the passphrase and history size.';
  } finally {
    busy = false;
  }
}
async function apply() {
  const approved = review;
  if (!approved?.newEntries || busy || !active) return;
  const ticket = generation;
  forget();
  busy = true;
  error = '';
  try {
    const added = await approved.commit();
    if (active && ticket === generation) note = added + ' entries restored locally. Nothing sent.';
  } catch {
    if (active && ticket === generation)
      error = 'Could not restore this review. Unlock the vault again.';
  } finally {
    busy = false;
  }
}
</script>

<details
  ontoggle={(event) => {
    active = event.currentTarget.open;
    if (!active) {
      reset();
      note = '';
      error = '';
    }
  }}
>
  <summary>Encrypted history vault · local file</summary>
  <p class="muted">
    Save a passphrase-protected copy of History (up to 5,000 rows and 4 MiB). Accounts, private keys
    and pending deliveries are never included. There is no passphrase recovery.
  </p>
  <label
    >Vault passphrase
    <input
      type="password"
      autocomplete="off"
      minlength="12"
      maxlength="200"
      bind:value={passphrase}
      disabled={busy}
    />
  </label>
  <button
    class="ghost"
    disabled={busy || passphrase.trim().length < 12}
    onclick={() => prepare('export')}
  >
    Download encrypted history vault
  </button>
  <label
    >Pick a local history vault <input
      type="file"
      accept=".json,application/json"
      onchange={select}
      disabled={busy}
    /></label
  >
  <button
    class="ghost"
    disabled={busy || !file || passphrase.trim().length < 12}
    onclick={() => prepare('unlock')}
  >
    Unlock vault and preview
  </button>
  {#if review}
    <p role="status">
      {review.newEntries} new; {review.existing} already present. Nothing restored yet.
    </p>
    <button class="primary" disabled={!review.newEntries || busy} onclick={apply}
      >Restore reviewed vault entries</button
    >
    <button
      class="ghost"
      onclick={() => {
        forget();
        note = 'Vault preview discarded. History did not change.';
      }}>Discard vault preview</button
    >
  {/if}
  {#if note}<p role="status">{note}</p>{/if}
  {#if error}<p role="alert">{error}</p>{/if}
</details>
