import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BackupFile } from './backup';
import {
  MAX_VAULT_FILE_BYTES,
  openPortableVault,
  previewPortableVault,
  sealPortableVault,
} from './portable-vault';
import { encrypt } from './e2ee/sync-engine';

const f = vi.hoisted(() => ({ review: vi.fn(), write: vi.fn() }));
vi.mock('./backup', async (load) => ({
  ...(await load<typeof import('./backup')>()),
  reviewBackupFile: f.review,
}));
const pass = 'fixture passphrase one';
const stamp = Date.UTC(2024, 0, 1);
const item = {
  id: 'fixture1',
  createdAt: stamp,
  status: 'queued',
  attempts: 0,
  delivered: {},
  destinationIds: ['trakt'],
  nextAttemptAt: stamp + 1,
  state: {
    kind: 'movie',
    connectorId: 'fixture',
    rawTitle: 'Synthetic private title',
    url: 'https://fixture.invalid/video?auth=private#secret',
    progress: 1,
    paused: false,
    capturedAt: stamp,
  },
};
const backup: BackupFile = {
  version: 2,
  exportedAt: stamp,
  credentialStoresIncluded: false,
  skippedRecords: 0,
  store: { history: [item] },
};
const file = (text: string) => new Blob([text]);
let sealed: string;

describe('local encrypted History vault', () => {
  beforeAll(async () => {
    sealed = await sealPortableVault(pass, backup);
  });
  beforeEach(() => {
    f.review.mockReset();
    f.write.mockReset();
    f.review.mockResolvedValue({ newEntries: 1, existing: 0, skipped: 0, commit: f.write });
  });
  it('round-trips only inert history and never stores passwords or uses provider paths', async () => {
    expect(sealed).not.toMatch(/fixture passphrase|Synthetic private title|fixture.invalid/);
    const result = await openPortableVault(pass, file(sealed));
    expect(result.store.history).toEqual([
      expect.objectContaining({ id: 'fixture1', status: 'pending' }),
    ]);
    expect(JSON.stringify(result)).not.toMatch(/destinationIds|nextAttemptAt|auth=private|#secret/);
    const preview = await previewPortableVault(pass, file(sealed));
    expect(f.review).toHaveBeenCalledOnce();
    expect(f.write).not.toHaveBeenCalled();
    await preview.commit();
    expect(f.write).toHaveBeenCalledOnce();
  });
  it('does not run the backup review on wrong passphrase or authenticating damaged bytes', async () => {
    await expect(previewPortableVault('fixture but different key', file(sealed))).rejects.toThrow(
      /authenticate/,
    );
    const doc = JSON.parse(sealed);
    const text: string = doc.envelope.ciphertext;
    doc.envelope.ciphertext = (text[0] === 'A' ? 'B' : 'A') + text.slice(1);
    await expect(previewPortableVault(pass, file(JSON.stringify(doc)))).rejects.toThrow(
      /authenticate/,
    );
    expect(f.review).not.toHaveBeenCalled();
    expect(f.write).not.toHaveBeenCalled();
  });
  it('rejects oversized input and attacker-controlled rounds before Web Crypto is entered', async () => {
    const derive = vi.spyOn(crypto.subtle, 'deriveKey');
    try {
      await expect(
        previewPortableVault(pass, file('x'.repeat(MAX_VAULT_FILE_BYTES + 1))),
      ).rejects.toThrow(/file limit/);
      for (const rounds of [0, 999999999, 599999, 600001]) {
        const doc = JSON.parse(sealed);
        doc.envelope.iterations = rounds;
        await expect(previewPortableVault(pass, file(JSON.stringify(doc)))).rejects.toThrow(
          /envelope limits/,
        );
      }
      expect(derive).not.toHaveBeenCalled();
      expect(f.review).not.toHaveBeenCalled();
    } finally {
      derive.mockRestore();
    }
  });
  it('refuses valid ciphertext from another use and incompatible exported row schemas', async () => {
    const root = JSON.parse(sealed);
    root.envelope = await encrypt(pass, { operations: [], replayIds: [] }, 1);
    await expect(previewPortableVault(pass, file(JSON.stringify(root)))).rejects.toThrow(
      /vault history/,
    );
    await expect(
      sealPortableVault(pass, { ...backup, store: { ...backup.store, queue: [] } }),
    ).rejects.toThrow(/vault history/i);
    await expect(
      sealPortableVault(pass, { ...backup, store: { history: [item, item] } }),
    ).rejects.toThrow(/duplicate/);
    expect(f.review).not.toHaveBeenCalled();
  });
});
