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

import { exportStore, importStore, toCsv } from './backup';
import type { ScrobbleEvent } from '../types';

function event(overrides: Partial<ScrobbleEvent> = {}): ScrobbleEvent {
  return {
    id: 'abc',
    state: {
      connectorId: 'generic-video',
      kind: 'show',
      url: 'https://example.com/watch',
      rawTitle: 'A Show',
      season: 1,
      episode: 2,
      progress: 0.9,
      paused: false,
      capturedAt: 0,
    },
    status: 'sent',
    attempts: 1,
    delivered: {},
    createdAt: 1_700_000_000_000,
    ...overrides,
  };
}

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
    expect((backup.store['history'] as Array<{ id: string }>).map((e) => e.id)).toEqual(['a', 'b']);
    expect(backup.store['settings']).toEqual({ theme: 'dark' });
  });
});

describe('toCsv', () => {
  it('writes a header and one row per event', () => {
    const csv = toCsv([event()]);
    const [header, row] = csv.split('\n');
    expect(header).toBe(
      'id,kind,title,creator,season,episode,chapter,progress,status,resolved_title,resolved_ids,created_at',
    );
    expect(row).toBe('abc,show,A Show,,1,2,,0.9,sent,,,2023-11-14T22:13:20.000Z');
  });

  it('quotes titles that contain commas or quotes', () => {
    const csv = toCsv([event({ state: { ...event().state, rawTitle: 'Hello, "World"' } })]);
    expect(csv.split('\n')[1]).toContain('"Hello, ""World"""');
  });

  it('includes the resolved title and ids when the event was resolved', () => {
    const csv = toCsv([
      event({
        resolved: {
          kind: 'show',
          title: 'A Show (2020)',
          ids: { trakt: 42, tvdb: 7 },
          confidence: 0.9,
          source: 'search',
        },
      }),
    ]);
    expect(csv).toContain(',sent,A Show (2020),trakt:42 tvdb:7,');
  });

  it('is just the header for an empty log', () => {
    expect(toCsv([]).split('\n')).toHaveLength(1);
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

  it('caps history at HISTORY_LIMIT (5000) when merging backups', async () => {
    // Seed 4000 entries locally
    const localEntries = Array.from({ length: 4000 }, (_, i) => ({
      id: `local-${i}`,
      state: {},
      status: 'sent',
      attempts: 1,
      delivered: {},
    }));
    store.set('history', localEntries);

    // Import 2000 new entries
    const importedEntries = Array.from({ length: 2000 }, (_, i) => ({
      id: `import-${i}`,
      state: {},
      status: 'sent',
      attempts: 1,
      delivered: {},
    }));

    await importStore({
      version: 1,
      exportedAt: Date.now(),
      store: { history: importedEntries },
    });

    const merged = store.get('history') as Array<{ id: string }>;
    expect(merged).toHaveLength(5000);
    // Oldest local entries fall off the front; newest entries retained
    expect(merged[0]?.id).toBe('local-1000');
    expect(merged[merged.length - 1]?.id).toBe('import-1999');
  });

  it('updates history when existing is already at 5000 cap and new entries are imported', async () => {
    // Seed exactly 5000 entries locally
    const localEntries = Array.from({ length: 5000 }, (_, i) => ({
      id: `local-${i}`,
      state: { rawTitle: `Local ${i}`, kind: 'movie' },
      status: 'sent',
      attempts: 1,
      delivered: {},
    }));
    store.set('history', localEntries);

    // Import 10 new entries
    const importedEntries = Array.from({ length: 10 }, (_, i) => ({
      id: `new-${i}`,
      state: { rawTitle: `New ${i}`, kind: 'movie' },
      status: 'sent',
      attempts: 1,
      delivered: {},
    }));

    await importStore({
      version: 1,
      exportedAt: Date.now(),
      store: { history: importedEntries },
    });

    const merged = store.get('history') as Array<{ id: string }>;
    expect(merged).toHaveLength(5000);
    expect(merged[merged.length - 1]?.id).toBe('new-9');
    expect(merged[merged.length - 10]?.id).toBe('new-0');
    expect(merged[0]?.id).toBe('local-10');
  });

  it('caps history at 5000 when importing into an empty/fresh store', async () => {
    // Store is empty (no 'history' key in local)
    expect(store.has('history')).toBe(false);

    const importedEntries = Array.from({ length: 6000 }, (_, i) => ({
      id: `import-${i}`,
      state: { rawTitle: `Title ${i}`, kind: 'movie' },
      status: 'sent',
      attempts: 1,
      delivered: {},
    }));

    await importStore({
      version: 1,
      exportedAt: Date.now(),
      store: { history: importedEntries },
    });

    const stored = store.get('history') as Array<{ id: string }>;
    expect(stored).toHaveLength(5000);
    expect(stored[0]?.id).toBe('import-1000');
    expect(stored[stored.length - 1]?.id).toBe('import-5999');
  });

  it('filters out corrupted or incomplete event objects in backup', async () => {
    store.set('history', [
      {
        id: 'valid-1',
        state: { rawTitle: 'Valid 1', kind: 'movie' },
        status: 'sent',
        attempts: 1,
        delivered: {},
      },
    ]);

    const corruptedImport = [
      { id: 'corrupt-1' }, // missing state and status
      { id: 'corrupt-2', state: null },
      { id: '', state: { rawTitle: 'Empty ID' }, status: 'sent' },
      null,
      'just a string',
      {
        id: 'valid-2',
        state: { rawTitle: 'Valid 2', kind: 'movie' },
        status: 'sent',
        attempts: 1,
        delivered: {},
      },
    ];

    await importStore({
      version: 1,
      exportedAt: Date.now(),
      store: { history: corruptedImport },
    });

    const stored = store.get('history') as Array<{ id: string }>;
    expect(stored).toHaveLength(2);
    expect(stored.map((e) => e.id)).toEqual(['valid-1', 'valid-2']);
  });

  it('rejects a backup with an unsupported version', async () => {
    await expect(importStore({ version: 999, exportedAt: Date.now(), store: {} })).rejects.toThrow(
      /version/i,
    );
    // Nothing was written.
    expect(store.size).toBe(0);
  });
});
