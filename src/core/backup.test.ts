import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BackupFile } from './backup';

const { store } = vi.hoisted(() => ({
  store: new Map<string, unknown>(),
}));

vi.mock('wxt/browser', () => ({
  browser: {
    storage: {
      local: {
        async get(key: string | null) {
          if (key === null) return Object.fromEntries(store);
          return store.has(key) ? { [key]: store.get(key) } : {};
        },
        async set(entries: Record<string, unknown>) {
          for (const [key, value] of Object.entries(entries)) {
            store.set(key, value);
          }
        },
        async remove(key: string) {
          store.delete(key);
        },
      },
    },
  },
}));

import { exportStore, importStore } from './backup';

function seed() {
  store.set('history', [
    { id: 'a', state: { rawTitle: 'A' }, status: 'sent', attempts: 1, delivered: {} },
    { id: 'b', state: { rawTitle: 'B' }, status: 'sent', attempts: 1, delivered: {} },
  ]);
  store.set('settings', { theme: 'dark' });
}

beforeEach(() => store.clear());

describe('exportStore', () => {
  it('wraps the whole store with a version field', async () => {
    seed();
    const backup = await exportStore();
    expect(backup.version).toBe(1);
    expect(typeof backup.exportedAt).toBe('number');
    expect((backup.store['history'] as unknown[]).map((e) => e.id)).toEqual(['a', 'b']);
    expect(backup.store['settings']).toEqual({ theme: 'dark' });
  });
});

describe('importStore', () => {
  it('round-trips: wipe then import restores an identical store', async () => {
    seed();
    const backup = await exportStore();
    store.clear();
    await importStore(JSON.parse(JSON.stringify(backup)) as BackupFile);
    const restored = Object.fromEntries(store);
    // The envelope's own bookkeeping fields are not part of the store.
    delete (backup as Partial<BackupFile>).exportedAt;
    expect(restored).toEqual({ ...backup.store });
  });

  it('merges by event id instead of overwriting the array', async () => {
    seed();
    const backup = await exportStore();
    // Local gains a third event after the export was taken.
    store.set('history', [
      ...(store.get('history') as unknown[]),
      { id: 'c', state: {}, status: 'pending', attempts: 0, delivered: {} },
    ]);
    await importStore(backup);
    expect((store.get('history') as Array<{ id: string }>).map((e) => e.id)).toEqual([
      'a',
      'b',
      'c',
    ]);
  });

  it('is idempotent: importing the same file twice changes nothing', async () => {
    seed();
    const backup = await exportStore();
    await importStore(backup);
    const once = Object.fromEntries(store);
    await importStore(backup);
    expect(Object.fromEntries(store)).toEqual(once);
  });

  it('rejects a backup with an unsupported version', async () => {
    await expect(importStore({ version: 999, exportedAt: Date.now(), store: {} })).rejects.toThrow(
      /version/i,
    );
    // Nothing was written.
    expect(store.size).toBe(0);
  });
});
