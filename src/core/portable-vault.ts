import { BACKUP_VERSION, portableEvent, reviewBackupFile, type BackupFile } from './backup';
import { decrypt, encrypt } from './e2ee/sync-engine';
import type { Envelope } from './e2ee/sync-contract';

const FORMAT = 'omniscrobbler-local-history-vault';
const MAX_CONTENT_BYTES = 4 * 1024 * 1024;
const MAX_ROWS = 5000;
const VAULT_KEY_VERSION = 1;
const VAULT_ITERATIONS = 600_000;
const MAX_CIPHERTEXT_CHARS = Math.ceil((MAX_CONTENT_BYTES + 16) / 3) * 4;
export const MAX_VAULT_FILE_BYTES = MAX_CIPHERTEXT_CHARS + 1024;
const encoder = new TextEncoder();

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function keys(value: Record<string, unknown>, allowed: readonly string[]) {
  return (
    Object.keys(value).length === allowed.length &&
    allowed.every((key) => Object.hasOwn(value, key))
  );
}
function passphraseValid(value: string) {
  return (
    typeof value === 'string' &&
    value.length >= 12 &&
    value.length <= 200 &&
    value.trim().length >= 12
  );
}

function parseVaultBackup(value: unknown): BackupFile {
  if (
    !record(value) ||
    !keys(value, [
      'version',
      'exportedAt',
      'credentialStoresIncluded',
      'skippedRecords',
      'store',
    ]) ||
    value.version !== BACKUP_VERSION ||
    value.credentialStoresIncluded !== false ||
    !Number.isSafeInteger(value.exportedAt) ||
    Number(value.exportedAt) < 0 ||
    !Number.isSafeInteger(value.skippedRecords) ||
    Number(value.skippedRecords) < 0 ||
    !record(value.store) ||
    !keys(value.store, ['history']) ||
    !Array.isArray(value.store.history) ||
    value.store.history.length > MAX_ROWS
  )
    throw new Error('Unsupported vault history.');
  const ids = new Set<string>();
  const history = value.store.history.map((raw: unknown) => {
    const row = portableEvent(raw);
    if (!row || ids.has(row.id)) throw new Error('Invalid or duplicate vault history entry.');
    ids.add(row.id);
    return row;
  });
  return {
    version: BACKUP_VERSION,
    exportedAt: Number(value.exportedAt),
    credentialStoresIncluded: false,
    skippedRecords: Number(value.skippedRecords),
    store: { history },
  };
}

function parseSealed(data: unknown): Envelope {
  if (
    !record(data) ||
    !keys(data, ['format', 'version', 'envelope']) ||
    data.format !== FORMAT ||
    data.version !== 1 ||
    !record(data.envelope)
  )
    throw new Error('Unsupported local vault.');
  const e = data.envelope;
  if (
    !keys(e, ['version', 'keyVersion', 'iterations', 'salt', 'nonce', 'ciphertext']) ||
    e.version !== 1 ||
    e.keyVersion !== VAULT_KEY_VERSION ||
    e.iterations !== VAULT_ITERATIONS ||
    typeof e.salt !== 'string' ||
    e.salt.length !== 24 ||
    typeof e.nonce !== 'string' ||
    e.nonce.length !== 16 ||
    typeof e.ciphertext !== 'string' ||
    e.ciphertext.length < 24 ||
    e.ciphertext.length > MAX_CIPHERTEXT_CHARS
  )
    throw new Error('Unsupported vault envelope limits.');
  const padding = e.ciphertext.endsWith('==') ? 2 : e.ciphertext.endsWith('=') ? 1 : 0;
  const sealedBytes = e.ciphertext.length * 0.75 - padding;
  if (!Number.isInteger(sealedBytes) || sealedBytes > MAX_CONTENT_BYTES + 16)
    throw new Error('Unsupported vault envelope limits.');
  return {
    version: 1,
    keyVersion: VAULT_KEY_VERSION,
    iterations: VAULT_ITERATIONS,
    salt: e.salt,
    nonce: e.nonce,
    ciphertext: e.ciphertext,
  };
}

/** Reuse the authenticated Web Crypto envelope. This file never contains credentials or dispatch intent. */
export async function sealPortableVault(passphrase: string, backup: BackupFile): Promise<string> {
  if (!passphraseValid(passphrase))
    throw new Error('Use a passphrase between 12 and 200 characters.');
  const payload = { format: FORMAT, version: 1, backup: parseVaultBackup(backup) };
  if (encoder.encode(JSON.stringify(payload)).byteLength > MAX_CONTENT_BYTES)
    throw new Error('The local vault exceeds its 4 MiB data limit.');
  const envelope = await encrypt(passphrase, payload, VAULT_KEY_VERSION);
  const content = JSON.stringify({ format: FORMAT, version: 1, envelope });
  if (encoder.encode(content).byteLength > MAX_VAULT_FILE_BYTES)
    throw new Error('The local vault exceeds its file limit.');
  return content;
}

export async function openPortableVault(passphrase: string, file: Blob): Promise<BackupFile> {
  if (!passphraseValid(passphrase))
    throw new Error('Use a passphrase between 12 and 200 characters.');
  if (file.size < 1 || file.size > MAX_VAULT_FILE_BYTES)
    throw new Error('The local vault exceeds its file limit.');
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()));
  } catch {
    throw new Error('Unsupported local vault file.');
  }
  const envelope = parseSealed(raw);
  let opened: unknown;
  try {
    opened = await decrypt(passphrase, envelope);
  } catch {
    throw new Error('Could not authenticate this vault. Check the file and passphrase.');
  }
  // Require the independently authenticated payload shape as well as the outer file marker.
  if (
    !record(opened) ||
    !keys(opened, ['format', 'version', 'backup']) ||
    opened.format !== FORMAT ||
    opened.version !== 1
  )
    throw new Error('Unsupported vault history.');
  return parseVaultBackup(opened.backup);
}

/** A wrong key, damaged file, or incompatible history never reaches the write-capable review. */
export async function previewPortableVault(passphrase: string, file: Blob) {
  return reviewBackupFile(await openPortableVault(passphrase, file));
}
