import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BackupFile } from './backup';

const { store, failWrite } = vi.hoisted(() => ({
  store: new Map<string, unknown>(),
  failWrite: { value: undefined as unknown },
}));

vi.mock('wxt/browser', async () => ({
  browser: {
    storage: (await import('../test/fake-storage')).fakeStorage(store, {
      beforeSet: () => {
        if (failWrite.value !== undefined) throw failWrite.value;
      },
    }),
  },
}));

import {
  exportLegacyHistoryRecovery,
  exportStore,
  importStore,
  portableEvent,
  toCsv,
} from './backup';
import { generateOccurrenceId } from './id';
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
  store.set('history', [event({ id: 'a', createdAt: 1 }), event({ id: 'b', createdAt: 2 })]);
  store.set('settings', { theme: 'dark', llmApiKey: 'private-key' });
}

beforeEach(() => {
  store.clear();
  failWrite.value = undefined;
});

describe('exportStore', () => {
  it('exports only portable history with a version field', async () => {
    seed();
    const backup = await exportStore();
    expect(backup.version).toBe(2);
    expect(typeof backup.exportedAt).toBe('number');
    expect((backup.store['history'] as Array<{ id: string }>).map((e) => e.id)).toEqual(['a', 'b']);
    expect(backup.store['settings']).toBeUndefined();
  });
});

describe('portable release decisions', () => {
  it.each(['unreviewed', 'kept-local', 'review-match'] as const)(
    'keeps %s releases inert after import',
    (releaseReview) => {
      const local = portableEvent(event({ status: 'needs-confirmation', releaseReview }));
      expect(local).toMatchObject({ status: 'pending', releaseReview: 'kept-local' });
      expect(local?.resolutionPending).toBeUndefined();
      expect(local?.destinationIds).toBeUndefined();
    },
  );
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
      event({ id: 'c', createdAt: 3, status: 'pending' }),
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
    const localEntries = Array.from({ length: 4000 }, (_, i) =>
      event({ id: `local-${i}`, createdAt: i }),
    );
    store.set('history', localEntries);

    // Import 2000 new entries
    const importedEntries = Array.from({ length: 2000 }, (_, i) =>
      event({ id: `import-${i}`, createdAt: 4000 + i }),
    );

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
    const localEntries = Array.from({ length: 5000 }, (_, i) =>
      event({ id: `local-${i}`, createdAt: i }),
    );
    store.set('history', localEntries);

    // Import 10 new entries
    const importedEntries = Array.from({ length: 10 }, (_, i) =>
      event({ id: `new-${i}`, createdAt: 5000 + i }),
    );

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

    const importedEntries = Array.from({ length: 6000 }, (_, i) =>
      event({ id: `import-${i}`, createdAt: i }),
    );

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
    store.set('history', [event({ id: 'valid-1', createdAt: 1 })]);

    const corruptedImport = [
      { id: 'corrupt-1' }, // missing state and status
      { id: 'corrupt-2', state: null },
      { id: '', state: { rawTitle: 'Empty ID' }, status: 'sent' },
      null,
      'just a string',
      event({ id: 'valid-2', createdAt: 2 }),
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

describe('blocked legacy History recovery', () => {
  it('saves local-only History and queue occurrences without rewriting storage or credentials', async () => {
    const first = event({ id: 'legacy-local', status: 'pending' });
    const unbound = event({
      id: 'legacy-unbound',
      status: 'queued',
      attempts: 5,
      expandDestinations: true,
      state: { ...event().state, url: 'https://example.test/item?secret=fixture-private' },
      backendRetry: { trakt: { attempts: 2, lastError: 'fixture-private' } },
    });
    const invalid = event({ id: 'nonportable-' + String.fromCodePoint(0x1ffff) });
    store.set('history', [first, invalid]);
    store.set('queue', [unbound]);
    store.set('backends:trakt', { token: 'fixture-private' });
    const preserved = structuredClone(store);
    const recovery = await exportLegacyHistoryRecovery();
    expect(recovery.skippedRecords).toBe(1);
    expect(recovery.credentialStoresIncluded).toBe(false);
    expect(
      recovery.store.history
        .map(({ id, status, attempts }) => ({ id, status, attempts }))
        .sort((a, b) => a.id.localeCompare(b.id)),
    ).toEqual([
      { id: 'legacy-local', status: 'pending', attempts: 0 },
      { id: 'legacy-unbound', status: 'pending', attempts: 0 },
    ]);
    expect(JSON.stringify(recovery)).not.toMatch(
      /fixture-private|backendRetry|expandDestinations|destinationIds/,
    );
    expect(store).toEqual(preserved);
    store.clear();
    expect(await importStore(recovery)).toMatchObject({ added: 2 });
    expect(store.has('queue')).toBe(false);
    expect(store.has('backends:trakt')).toBe(false);
  });

  it('refuses unknown or oversized legacy shapes rather than offering a partial snapshot', async () => {
    store.set('history', { records: [] });
    await expect(exportLegacyHistoryRecovery()).rejects.toThrow('cannot be safely recovered');
    store.set(
      'history',
      Array.from({ length: 25001 }, () => event()),
    );
    await expect(exportLegacyHistoryRecovery()).rejects.toThrow('exceeds the recovery limit');
  });
});

describe('portable backup safety', () => {
  it('excludes credentials and active state but preserves unsent history', async () => {
    const queued = event({ id: 'unsent', status: 'queued' });
    store.set('queue', [queued]);
    store.set('backends:trakt', { accessToken: 'token-secret' });
    store.set('backends:neodb:app:example', { clientSecret: 'app-secret' });
    store.set('settings', { llmApiKey: 'llm-secret' });
    store.set('session', { rawTitle: 'active' });
    const backup = await exportStore();

    expect(Object.keys(backup.store)).toEqual(['history']);
    expect(JSON.stringify(backup)).not.toContain('secret');
    expect(backup.store.history).toEqual([
      expect.objectContaining({ id: 'unsent', status: 'pending' }),
    ]);
  });

  it('imports legacy queues as inert records without importing other keys', async () => {
    const existing = event({ id: 'local', status: 'queued' });
    store.set('queue', [existing]);
    store.set('backends:trakt', { accessToken: 'local-token' });

    await importStore({
      version: 1,
      exportedAt: 10,
      store: {
        queue: [event({ id: 'imported', status: 'queued' })],
        'backends:trakt': { accessToken: 'forged-token' },
        'backends:webhook': { url: 'https://example.com' },
        arbitrary: true,
      },
    });

    expect(store.get('queue')).toEqual([existing]);
    expect(store.get('backends:trakt')).toEqual({ accessToken: 'local-token' });
    expect(store.has('backends:webhook')).toBe(false);
    expect(store.has('arbitrary')).toBe(false);
    expect(store.get('history')).toEqual([
      expect.objectContaining({ id: 'imported', status: 'pending' }),
    ]);
  });

  it('does not evict newer history when importing an old archive', async () => {
    const latest = Array.from({ length: 5000 }, (_, i) =>
      event({ id: `local-${i}`, createdAt: 100 + i }),
    );
    store.set('history', latest);
    await importStore({
      version: 1,
      exportedAt: 99,
      store: { history: [event({ id: 'old', createdAt: 1 })] },
    });
    expect(store.get('history')).toEqual(latest);
  });

  it('deduplicates duplicate ids within an imported file', async () => {
    await importStore({
      version: 1,
      exportedAt: 10,
      store: { history: [event(), event()] },
    });
    expect(store.get('history')).toHaveLength(1);
  });

  it.each(['=1+1', '+1+1', '-2+3', '@SUM(A1)', '  =1+1'])(
    'neutralizes spreadsheet formulas in text fields: %s',
    (rawTitle) => {
      expect(toCsv([event({ state: { ...event().state, rawTitle } })])).toContain(`,'${rawTitle},`);
    },
  );
});

describe('CS-092b backup boundaries', () => {
  it('exports and restores bounded legacy playback overshoot', async () => {
    const old = event({ state: { ...event().state, progress: 1.001 } });
    store.set('history', [old]);
    const backup = await exportStore();
    expect(backup.skippedRecords).toBe(0);
    expect(backup.store.history).toEqual([
      expect.objectContaining({ state: expect.objectContaining({ progress: 1 }) }),
    ]);
    store.clear();
    await importStore(backup);
    expect(store.get('history')).toEqual(backup.store.history);
  });

  it.each([1, 2])('normalizes bounded overshoot in version %s', async (version) => {
    await importStore({
      version,
      exportedAt: 10,
      store: { history: [event({ state: { ...event().state, progress: 1.05 } })] },
    });
    expect(store.get('history')).toEqual([
      expect.objectContaining({ state: expect.objectContaining({ progress: 1 }) }),
    ]);
  });

  it.each([1.051, -0.01, Infinity, NaN])('rejects invalid progress %s', async (progress) => {
    const result = await importStore({
      version: 2,
      exportedAt: 10,
      store: { history: [event({ state: { ...event().state, progress } })] },
    });
    expect(result.skipped).toBe(1);
    expect(store.has('history')).toBe(false);
  });

  it('preserves local delivery flags on an id collision', async () => {
    const local = event({ status: 'pending', delivered: { mal: 'failed' } });
    store.set('history', [local]);
    await importStore({
      version: 2,
      exportedAt: 10,
      store: { history: [event({ delivered: { trakt: 'ok', mal: 'ok' } })] },
    });
    expect(store.get('history')).toEqual([local]);
    expect(store.has('queue')).toBe(false);
  });

  it.each([1, 2])(
    'does not restore an ID the version %i reader cannot export losslessly',
    async (version) => {
      const valid = 'occurrence-' + String.fromCharCode(0xfffd);
      const corrupted = 'occurrence-' + String.fromCharCode(0xd800);
      const noncharacter = 'occurrence-' + String.fromCodePoint(0x1ffff);
      const restored = await importStore({
        version,
        exportedAt: 1,
        store: {
          history: [event({ id: corrupted }), event({ id: noncharacter }), event({ id: valid })],
        },
      });
      expect(restored).toEqual({ added: 1, skipped: 2, outsideLimit: 0 });
      const backup = await exportStore();
      expect(backup.store.history).toEqual([expect.objectContaining({ id: valid })]);
      expect(backup.skippedRecords).toBe(0);
      expect(store.has('queue')).toBe(false);
    },
  );

  it('preserves a safe YouTube video id but removes credentials and unknown query keys', async () => {
    const url = 'https://user:pass@www.youtube.com/watch?v=abcdefghijk&token=secret#private';
    store.set('history', [event({ state: { ...event().state, url } })]);
    const backup = await exportStore();
    expect(backup.store.history).toEqual([
      expect.objectContaining({
        state: expect.objectContaining({ url: 'https://www.youtube.com/watch?v=abcdefghijk' }),
      }),
    ]);
  });

  it('round-trips Webtoons episode identity without retaining private query values', async () => {
    const url =
      'https://www.webtoons.com/en/fantasy/example/ep-2/viewer?title_no=0012&episode_no=02&token=secret#private';
    const state = { ...event().state, connectorId: 'webtoons', kind: 'manga' as const, url };
    store.set('history', [event({ state })]);
    const backup = await exportStore();
    const expected =
      'https://www.webtoons.com/en/fantasy/example/ep-2/viewer?title_no=12&episode_no=2';
    expect(backup.store.history).toEqual([
      expect.objectContaining({ state: expect.objectContaining({ url: expected }) }),
    ]);
    store.clear();
    await importStore(backup);
    expect(store.get('history')).toEqual(backup.store.history);
    expect(store.has('queue')).toBe(false);
  });

  it.each([
    'https://www.webtoons.com/en/a/b/ep-2/viewer?title_no=12&episode_no=2&episode_no=3',
    'https://www.webtoons.com/en/a/b/ep-2/viewer?title_no=0&episode_no=2',
    'https://webtoons.com.invalid/en/a/b/ep-2/viewer?title_no=12&episode_no=2',
  ])('strips ambiguous or untrusted Webtoons identity parameters (%s)', async (url) => {
    store.set('history', [event({ state: { ...event().state, url } })]);
    const backup = await exportStore();
    expect(backup.store.history).toEqual([
      expect.objectContaining({ state: expect.objectContaining({ url: url.split('?')[0] }) }),
    ]);
  });

  it('does not keep identity query keys on unrelated domains', async () => {
    const url = 'https://example.com/watch?v=abcdefghijk&token=secret';
    store.set('history', [event({ state: { ...event().state, url } })]);
    const backup = await exportStore();
    expect(backup.store.history).toEqual([
      expect.objectContaining({
        state: expect.objectContaining({ url: 'https://example.com/watch' }),
      }),
    ]);
  });

  it('rejects oversized record counts without changing existing history', async () => {
    const local = event({ id: 'local' });
    store.set('history', [local]);
    await expect(
      importStore({
        version: 2,
        exportedAt: 10,
        store: { history: Array.from({ length: 25001 }, () => event()) },
      }),
    ).rejects.toThrow(/record limit/i);
    expect(store.get('history')).toEqual([local]);
  });

  it('rejects oversized retained history without writing it', async () => {
    const local = event({ id: 'local' });
    store.set('history', [local]);
    const history = Array.from({ length: 3000 }, (_, i) =>
      event({ id: String(i), state: { ...event().state, rawTitle: 'a'.repeat(4096) } }),
    );
    await expect(importStore({ version: 2, exportedAt: 10, store: { history } })).rejects.toThrow(
      /storage budget/i,
    );
    expect(store.get('history')).toEqual([local]);
  });

  it('reports a storage quota rejection without changing existing history', async () => {
    const local = event({ id: 'local' });
    store.set('history', [local]);
    failWrite.value = new Error('QUOTA_BYTES quota exceeded');
    await expect(
      importStore({ version: 2, exportedAt: 10, store: { history: [event()] } }),
    ).rejects.toThrow(/not enough storage/i);
    expect(store.get('history')).toEqual([local]);
    expect(store.has('queue')).toBe(false);
  });
});

describe('CS-092b skeptical boundary checks', () => {
  it.each(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com'])(
    'preserves only a validated video ID on %s',
    async (host) => {
      const url = `https://${host}/watch?v=abcdefghijk&token=secret#private`;
      store.set('history', [event({ state: { ...event().state, url } })]);
      const backup = await exportStore();
      expect(backup.store.history).toEqual([
        expect.objectContaining({
          state: expect.objectContaining({ url: `https://${host}/watch?v=abcdefghijk` }),
        }),
      ]);
    },
  );

  it.each([
    ['https://notyoutube.com/watch?v=abcdefghijk', 'https://notyoutube.com/watch'],
    [
      'https://youtube.com.example.com/watch?v=abcdefghijk',
      'https://youtube.com.example.com/watch',
    ],
    ['https://www.youtube.com/watch?v=too-short', 'https://www.youtube.com/watch'],
    ['https://www.youtube.com/watch?v=abcdefghijk&v=12345678901', 'https://www.youtube.com/watch'],
    ['https://www.youtube.com/account?v=abcdefghijk', 'https://www.youtube.com/account'],
  ])('strips unreviewed query identity from %s', async (url, expected) => {
    store.set('history', [event({ state: { ...event().state, url } })]);
    const backup = await exportStore();
    expect(backup.store.history).toEqual([
      expect.objectContaining({ state: expect.objectContaining({ url: expected }) }),
    ]);
  });

  it('counts UTF-8 bytes, not JavaScript string length, before a history write', async () => {
    const local = event({ id: 'local' });
    store.set('history', [local]);
    const history = Array.from({ length: 1000 }, (_, i) =>
      event({ id: String(i), state: { ...event().state, rawTitle: '漫画'.repeat(2048) } }),
    );
    const serialized = JSON.stringify(history);
    expect(serialized.length).toBeLessThan(8 * 1024 * 1024);
    expect(new TextEncoder().encode(serialized).byteLength).toBeGreaterThan(8 * 1024 * 1024);
    await expect(importStore({ version: 2, exportedAt: 10, store: { history } })).rejects.toThrow(
      /storage budget/i,
    );
    expect(store.get('history')).toEqual([local]);
  });

  it.each([
    new Error('QUOTA_BYTES quota exceeded'),
    new DOMException('Storage full', 'QuotaExceededError'),
    { name: 'NS_ERROR_DOM_QUOTA_REACHED', message: 'Storage full' },
    'NS_ERROR_DOM_QUOTA_REACHED',
  ])('normalizes quota failure %s without writing history', async (failure) => {
    const local = event({ id: 'local' });
    store.set('history', [local]);
    failWrite.value = failure;
    await expect(
      importStore({ version: 2, exportedAt: 10, store: { history: [event()] } }),
    ).rejects.toThrow(/not enough storage/i);
    expect(store.get('history')).toEqual([local]);
  });

  it('bounds combined legacy history and queue before inspecting any records', async () => {
    const invalid = {
      get id() {
        throw new Error('Record must not be inspected');
      },
    };
    await expect(
      importStore({
        version: 1,
        exportedAt: 10,
        store: {
          history: Array.from({ length: 12500 }, () => invalid),
          queue: Array.from({ length: 12501 }, () => invalid),
        },
      }),
    ).rejects.toThrow(/record limit/i);
    expect(store.has('history')).toBe(false);
  });
});

it('never imports or exports dedicated LLM credentials', async () => {
  store.set('credentials:llm', { apiKey: 'local-secret' });
  expect(JSON.stringify(await exportStore())).not.toContain('local-secret');
  await importStore({
    version: 1,
    exportedAt: 1,
    store: {
      history: [],
      'credentials:llm': { apiKey: 'injected' },
    },
  });
  expect(store.get('credentials:llm')).toEqual({ apiKey: 'local-secret' });
});

describe('CS-095 portable occurrence history', () => {
  it.each([1, 2])(
    'round-trips UUIDv7 without restoring volatile state (backup v%s)',
    async (version) => {
      const id = generateOccurrenceId(1_700_000_000_000);
      const record = event({ id, status: 'pending', resolutionPending: true });
      store.set('history', [record]);
      store.set('sessions', { fixture: { occurrenceId: id } });
      store.set('resolveCache', { fixture: { private: 'not portable' } });
      const backup = await exportStore();
      expect(Object.keys(backup.store)).toEqual(['history']);
      expect(backup.store.history).toEqual([expect.objectContaining({ id, status: 'pending' })]);
      expect((backup.store.history as ScrobbleEvent[])[0]?.resolutionPending).toBeUndefined();
      store.clear();
      const hostile = {
        ...backup,
        version,
        store: {
          ...backup.store,
          sessions: { injected: true },
          resolveCache: { injected: true },
        },
      };
      await importStore(hostile);
      await importStore(hostile);
      expect(store.get('history')).toEqual(backup.store.history);
      expect(store.has('sessions')).toBe(false);
      expect(store.has('resolveCache')).toBe(false);
      expect(store.has('queue')).toBe(false);
    },
  );
});
