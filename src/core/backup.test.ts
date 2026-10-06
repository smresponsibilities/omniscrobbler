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

  it('rejects a backup with an unsupported version', async () => {
    await expect(importStore({ version: 999, exportedAt: Date.now(), store: {} })).rejects.toThrow(
      /version/i,
    );
    // Nothing was written.
    expect(store.size).toBe(0);
  });
});
