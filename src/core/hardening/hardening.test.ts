import 'fake-indexeddb/auto';
import { createHash } from 'node:crypto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScrobbleEvent } from '../../types';
import { LedgerDatabase, readRequest, type LedgerStore } from '../ledger/database';
import { Ledger } from '../ledger/ledger';
import type {
  ArchiveFile,
  ArchiveManifest,
  ArchivePart,
  DestinationEvidence,
  HardeningImplementation,
} from './hardening-contract';

const { store } = vi.hoisted(() => ({ store: new Map<string, unknown>() }));
vi.mock('wxt/browser', async () => ({
  browser: { storage: (await import('../../test/fake-storage')).fakeStorage(store) },
}));

const implementations = import.meta.glob<HardeningImplementation>('./engine.ts', { eager: true });
const NOW = 1_800_000_000_000;
const LEASE = 60_000;
const PART_BYTES = 8 * 1024 * 1024;
let factory: IDBFactory;
let database: LedgerDatabase;
let clock: number;

function engine() {
  const module = implementations['./engine.ts'];
  if (!module) throw new Error('CS-104 red-first: missing hardening engine.ts');
  return module.createHardeningEngine({ database, factory, now: () => clock, leaseMs: LEASE });
}

beforeEach(async () => {
  store.clear();
  factory = new IDBFactory();
  vi.stubGlobal('indexedDB', factory);
  database = new LedgerDatabase(factory);
  clock = NOW;
  await new Ledger(database).migrate(async () => ({}));
});

afterEach(() => {
  database.close();
  vi.unstubAllGlobals();
});

async function names() {
  return (await factory.databases()).map((entry) => entry.name);
}

async function rows(store: LedgerStore): Promise<unknown[]> {
  return database.transact([store], 'readonly', (tx, finish) => {
    readRequest(tx, tx.objectStore(store).getAll(), (values) => finish(values as unknown[]));
  });
}

function occurrence(id: string, title = 'Fixture'): ScrobbleEvent {
  return {
    id,
    createdAt: NOW,
    state: {
      connectorId: 'fixture',
      kind: 'movie',
      url: 'https://media.invalid/watch',
      rawTitle: title,
      progress: 1,
      paused: false,
      capturedAt: NOW,
    },
    resolved: {
      kind: 'movie',
      title,
      ids: { tmdb: 42 },
      confidence: 1,
      source: 'user',
    },
    status: 'sent',
    attempts: 0,
    delivered: { trakt: 'ok' },
  };
}

async function seed(events: readonly ScrobbleEvent[]) {
  await database.transact(['events'], 'readwrite', (tx, finish) => {
    for (const event of events) tx.objectStore('events').add(event);
    finish(undefined);
  });
}

const sha = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');

function chain(parts: readonly ArchivePart[]) {
  return parts.reduce(
    (previous, part) =>
      sha(
        JSON.stringify([
          previous,
          part.index,
          part.filename,
          part.bytes,
          part.occurrenceCount,
          part.sha256,
        ]),
      ),
    '0'.repeat(64),
  );
}

function file(index: number, history: unknown[]): ArchiveFile {
  return {
    filename: 'fixture-part-' + index + '.json',
    blob: new Blob(
      [
        JSON.stringify({
          version: 2,
          exportedAt: NOW,
          credentialStoresIncluded: false,
          store: { history },
        }),
      ],
      { type: 'application/json' },
    ),
  };
}

async function manifest(files: readonly ArchiveFile[], counts: readonly number[]) {
  const parts = await Promise.all(
    files.map(async (part, index): Promise<ArchivePart> => ({
      index: index + 1,
      filename: part.filename,
      bytes: part.blob.size,
      occurrenceCount: counts[index] ?? 0,
      sha256: sha(new Uint8Array(await part.blob.arrayBuffer())),
    })),
  );
  const result: ArchiveManifest = {
    schemaVersion: 2,
    format: 'portable-backup-v2-chain',
    occurrenceCount: counts.reduce((sum, count) => sum + count, 0),
    parts,
    chainSha256: chain(parts),
  };
  return result;
}

async function fixture() {
  const files = [file(1, [occurrence('one')]), file(2, [occurrence('two')])];
  return { files, manifest: await manifest(files, [1, 1]) };
}

describe('CS-104 scratch lease recovery', () => {
  it('creates a registered scratch database with a finite lease', async () => {
    const lease = await engine().acquireScratch();
    expect(await names()).toContain(lease.name);
    expect(lease.epoch).toBeGreaterThan(0);
    expect(lease.expiresAt).toBe(NOW + LEASE);
    expect(await rows('meta')).not.toEqual([]);
  });

  it('reclaims an expired abandoned partition after reopening the ledger', async () => {
    const lease = await engine().acquireScratch();
    database.close();
    database = new LedgerDatabase(factory);
    clock += LEASE + 1;
    expect(await engine().sweepScratch()).toContain(lease.name);
    expect(await names()).not.toContain(lease.name);
  });

  it('preserves a fresh partition while reclaiming an expired one', async () => {
    const api = engine();
    const expired = await api.acquireScratch();
    clock += LEASE + 1;
    const fresh = await api.acquireScratch();
    expect(await api.sweepScratch()).toContain(expired.name);
    expect(await names()).toContain(fresh.name);
  });

  it('renews with an increasing fence and rejects stale renewal', async () => {
    const api = engine();
    const lease = await api.acquireScratch();
    clock += 1;
    const renewed = await api.renewScratch(lease);
    expect(renewed?.epoch).toBeGreaterThan(lease.epoch);
    expect(renewed?.expiresAt).toBe(clock + LEASE);
    expect(await api.renewScratch(lease)).toBeUndefined();
  });

  it('cannot release a renewed partition using its old fence', async () => {
    const api = engine();
    const lease = await api.acquireScratch();
    const renewed = await api.renewScratch(lease);
    expect(renewed).toBeDefined();
    expect(await api.releaseScratch(lease)).toBe(false);
    expect(await names()).toContain(lease.name);
  });

  it('never deletes an unregistered similarly named database', async () => {
    const api = engine();
    const unrelated = new LedgerDatabase(factory, 'omniscrobbler-cs101-export-unregistered');
    await unrelated.open();
    unrelated.close();
    clock += LEASE + 1;
    await api.sweepScratch();
    expect(await names()).toContain('omniscrobbler-cs101-export-unregistered');
    expect(await names()).toContain('omniscrobbler-ledger');
  });

  it('makes normal release and repeated sweep idempotent', async () => {
    const api = engine();
    const lease = await api.acquireScratch();
    expect(await api.releaseScratch(lease)).toBe(true);
    expect(await api.releaseScratch(lease)).toBe(false);
    clock += LEASE + 1;
    expect(await api.sweepScratch()).toEqual([]);
    expect(await names()).not.toContain(lease.name);
  });

  it('does not expire a fresh lease after clock rollback', async () => {
    const api = engine();
    const lease = await api.acquireScratch();
    clock -= LEASE * 2;
    expect(await api.sweepScratch()).not.toContain(lease.name);
    expect(await names()).toContain(lease.name);
  });
});

describe('CS-104 ordered multipart restore', () => {
  it('exports more than 8 MiB as independently verified bounded parts', async () => {
    const api = engine();
    await seed(Array.from({ length: 1150 }, (_, i) => occurrence('id-' + i, 'x'.repeat(4000))));
    const staged = await api.exportArchive(new AbortController().signal);
    try {
      const result = staged.manifest;
      expect(result.parts.length).toBeGreaterThan(1);
      expect(result.occurrenceCount).toBe(1150);
      expect(result.parts.reduce((sum, part) => sum + part.bytes, 0)).toBeGreaterThan(PART_BYTES);
      expect(result.chainSha256).toBe(chain(result.parts));
      const ids = new Set<string>();
      for (const [index, part] of result.parts.entries()) {
        expect(part.index).toBe(index + 1);
        const actual = await staged.part(part.index);
        expect(actual.filename).toBe(part.filename);
        expect(actual.blob.size).toBe(part.bytes);
        expect(part.bytes).toBeLessThanOrEqual(PART_BYTES);
        expect(part.occurrenceCount).toBeLessThanOrEqual(1000);
        expect(sha(new Uint8Array(await actual.blob.arrayBuffer()))).toBe(part.sha256);
        const parsed = JSON.parse(await actual.blob.text()) as {
          store: { history: ScrobbleEvent[] };
        };
        expect(parsed.store.history).toHaveLength(part.occurrenceCount);
        for (const event of parsed.store.history) ids.add(event.id);
      }
      expect(ids.size).toBe(1150);
    } finally {
      await staged.dispose();
    }
  });

  it('restores ordered parts without scheduling delivery', async () => {
    const api = engine();
    const input = await fixture();
    expect(
      await api.restoreArchive(input.manifest, input.files, new AbortController().signal),
    ).toEqual({ inserted: 2, existing: 0 });
    expect(await rows('events')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'one' }),
        expect.objectContaining({ id: 'two' }),
      ]),
    );
    expect(await rows('queue')).toEqual([]);
  });

  it('previews reversed browser file order in manifest order without writing live History', async () => {
    const api = engine();
    const input = await fixture();
    await seed([occurrence('two', 'Keep my correction')]);
    const signal = new AbortController().signal;
    const preview = await api.previewArchiveRestore(
      input.manifest,
      input.files.slice().reverse(),
      signal,
    );
    expect(preview.summary).toEqual({ parts: 2, newEntries: 1, existing: 1 });
    expect(await rows('events')).toEqual([occurrence('two', 'Keep my correction')]);
    expect(await rows('queue')).toEqual([]);
    expect(await preview.commit(signal)).toEqual({ inserted: 1, existing: 1 });
    expect(await rows('events')).toContainEqual(occurrence('two', 'Keep my correction'));
    await expect(preview.commit(signal)).rejects.toThrow('no longer available');
    expect(JSON.stringify(await rows('meta'))).not.toContain('cs-104:restore:');
  });

  it('refuses a stale preview atomically even when existing and missing counts are unchanged', async () => {
    const api = engine();
    const input = await fixture();
    const signal = new AbortController().signal;
    await seed([occurrence('one')]);
    const preview = await api.previewArchiveRestore(input.manifest, input.files, signal);
    expect(preview.summary).toEqual({ parts: 2, newEntries: 1, existing: 1 });
    await database.transact(['events'], 'readwrite', (tx, finish) => {
      tx.objectStore('events').delete('one');
      tx.objectStore('events').add(occurrence('two', 'New concurrent row'));
      finish(undefined);
    });
    await expect(preview.commit(signal)).rejects.toThrow('History changed since the preview');
    expect(await rows('events')).toEqual([occurrence('two', 'New concurrent row')]);
    expect(JSON.stringify(await rows('meta'))).not.toContain('cs-104:restore:');
  });

  it('rejects ambiguous names and never reattaches an orphaned account-bound job', async () => {
    const api = engine();
    const input = await fixture();
    const signal = new AbortController().signal;
    await expect(
      api.previewArchiveRestore(input.manifest, [input.files[0]!, input.files[0]!], signal),
    ).rejects.toThrow(/duplicate/i);
    const preview = await api.previewArchiveRestore(input.manifest, input.files, signal);
    const job = {
      eventId: 'two',
      backendId: 'trakt',
      accountId: 'isolated-account',
      status: 'pending',
      nextAttemptAt: Number.MAX_SAFE_INTEGER,
      attempts: 0,
    };
    await database.transact(['queue'], 'readwrite', (tx, finish) => {
      tx.objectStore('queue').add(job);
      finish(undefined);
    });
    await expect(preview.commit(signal)).rejects.toThrow('existing delivery or session state');
    expect(await rows('events')).toEqual([]);
    expect(await rows('queue')).toEqual([job]);
    await expect(api.previewArchiveRestore(input.manifest, input.files, signal)).rejects.toThrow(
      'existing delivery or session state',
    );
    expect(JSON.stringify(await rows('meta'))).not.toContain('cs-104:restore:');
  });

  it('releases staged bytes when a preview is discarded without affecting live records', async () => {
    const api = engine();
    const input = await fixture();
    const signal = new AbortController().signal;
    await seed([occurrence('prior')]);
    const preview = await api.previewArchiveRestore(input.manifest, input.files, signal);
    expect(JSON.stringify(await rows('meta'))).toContain('cs-104:restore:');
    await preview.dispose();
    await preview.dispose();
    await expect(preview.commit(signal)).rejects.toThrow('no longer available');
    expect(JSON.stringify(await rows('meta'))).not.toContain('cs-104:restore:');
    expect(await rows('events')).toEqual([occurrence('prior')]);
    expect(await rows('queue')).toEqual([]);
  });

  it('reimports idempotently', async () => {
    const api = engine();
    const input = await fixture();
    const signal = new AbortController().signal;
    await api.restoreArchive(input.manifest, input.files, signal);
    const before = await rows('events');
    expect(await api.restoreArchive(input.manifest, input.files, signal)).toEqual({
      inserted: 0,
      existing: 2,
    });
    expect(await rows('events')).toEqual(before);
    expect(await rows('queue')).toEqual([]);
  });

  it('preserves an existing local occurrence and account-bound receipt', async () => {
    const api = engine();
    await seed([occurrence('one', 'Local correction')]);
    const receipt = {
      eventId: 'one',
      backendId: 'trakt',
      accountId: 'local-account',
      outcome: 'uncertain',
      outcomeAt: NOW,
      attempts: 1,
    };
    await database.transact(['receipts'], 'readwrite', (tx, finish) => {
      tx.objectStore('receipts').add(receipt);
      finish(undefined);
    });
    const input = await fixture();
    await api.restoreArchive(input.manifest, input.files, new AbortController().signal);
    expect(await rows('events')).toContainEqual(occurrence('one', 'Local correction'));
    expect(await rows('receipts')).toEqual([receipt]);
    expect(await rows('queue')).toEqual([]);
  });

  it.each(['missing', 'extra', 'reordered', 'tampered', 'chain', 'count'] as const)(
    'rejects %s archive evidence before any mutation',
    async (fault) => {
      const api = engine();
      const input = await fixture();
      const files = input.files.slice();
      let descriptor = input.manifest;
      if (fault === 'missing') files.pop();
      if (fault === 'extra') files.push(file(3, [occurrence('three')]));
      if (fault === 'reordered') files.reverse();
      if (fault === 'tampered') files[1] = file(2, [occurrence('bad')]);
      if (fault === 'chain') descriptor = { ...descriptor, chainSha256: 'f'.repeat(64) };
      if (fault === 'count') descriptor = { ...descriptor, occurrenceCount: 3 };
      await seed([occurrence('prior')]);
      const before = await rows('events');
      await expect(
        api.restoreArchive(descriptor, files, new AbortController().signal),
      ).rejects.toThrow();
      expect(await rows('events')).toEqual(before);
      expect(await rows('queue')).toEqual([]);
      expect(await rows('receipts')).toEqual([]);
    },
  );

  it('rolls back when a later correctly hashed part contains an invalid record', async () => {
    const api = engine();
    const files = [file(1, [occurrence('one')]), file(2, [{ id: 'invalid' }])];
    const descriptor = await manifest(files, [1, 1]);
    await expect(
      api.restoreArchive(descriptor, files, new AbortController().signal),
    ).rejects.toThrow();
    expect(await rows('events')).toEqual([]);
    expect(await rows('queue')).toEqual([]);
  });

  it('cleans staged rows when cancelled while reading a later part, then retries safely', async () => {
    const api = engine();
    const input = await fixture();
    const controller = new AbortController();
    const second = input.files[1]!;
    const read = second.blob.arrayBuffer.bind(second.blob);
    const interrupted = vi.spyOn(second.blob, 'arrayBuffer').mockImplementation(async () => {
      expect(JSON.stringify(await rows('meta'))).toContain('cs-104:restore:');
      controller.abort();
      return read();
    });
    await seed([occurrence('prior')]);
    const before = await rows('events');
    try {
      await expect(
        api.restoreArchive(input.manifest, input.files, controller.signal),
      ).rejects.toThrow();
      expect(interrupted).toHaveBeenCalledOnce();
    } finally {
      interrupted.mockRestore();
    }
    expect(await rows('events')).toEqual(before);
    expect(await rows('queue')).toEqual([]);
    expect(await rows('receipts')).toEqual([]);
    expect(JSON.stringify(await rows('meta'))).not.toContain('cs-104:restore:');
    expect(
      await api.restoreArchive(input.manifest, input.files, new AbortController().signal),
    ).toEqual({ inserted: 2, existing: 0 });
  });

  it('rolls back a final transaction interrupted after an event add succeeds', async () => {
    const api = engine();
    const input = await fixture();
    await seed([occurrence('prior')]);
    const before = await rows('events');
    const controller = new AbortController();
    const add = IDBObjectStore.prototype.add;
    let interrupted = false;
    const spy = vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (
      this: IDBObjectStore,
      value: unknown,
      key?: IDBValidKey,
    ) {
      const request = add.call(this, value, key);
      if (this.name === 'events' && !interrupted) {
        request.addEventListener('success', () => {
          interrupted = true;
          controller.abort();
        });
      }
      return request;
    });
    try {
      await expect(
        api.restoreArchive(input.manifest, input.files, controller.signal),
      ).rejects.toThrow();
    } finally {
      spy.mockRestore();
    }
    expect(interrupted).toBe(true);
    expect(await rows('events')).toEqual(before);
    expect(await rows('queue')).toEqual([]);
    expect(await rows('receipts')).toEqual([]);
    expect(JSON.stringify(await rows('meta'))).not.toContain('cs-104:restore:');
    expect(
      await api.restoreArchive(input.manifest, input.files, new AbortController().signal),
    ).toEqual({ inserted: 2, existing: 0 });
  });

  it('rejects an aborted restore without visible mutation', async () => {
    const api = engine();
    const input = await fixture();
    const controller = new AbortController();
    controller.abort();
    await expect(
      api.restoreArchive(input.manifest, input.files, controller.signal),
    ).rejects.toThrow();
    expect(await rows('events')).toEqual([]);
    expect(await rows('queue')).toEqual([]);
  });
});

const evidence: DestinationEvidence[] = [
  { stage: 'preflight', reason: 'consent' },
  { stage: 'backoff', retryAt: NOW + 60_000 },
  { stage: 'account', reason: 'generation-mismatch' },
  { stage: 'http', statusClass: '5xx' },
  { stage: 'transport', reason: 'timeout' },
  { stage: 'settlement', outcome: 'uncertain' },
];

const input = (value: DestinationEvidence) => ({
  tabId: 1,
  documentId: 'document-a',
  destinationId: 'trakt',
  observedAt: NOW,
  evidence: value,
});

describe('CS-104 destination diagnostic evidence', () => {
  it.each(evidence)('records structured $stage evidence', async (value) => {
    const api = engine();
    await api.beginDocument(1, 'document-a');
    expect(await api.recordDestination(input(value))).toBe(true);
    expect(await api.inspectDestination(1)).toEqual([
      { destinationId: 'trakt', observedAt: NOW, evidence: value },
    ]);
  });

  it('projects only allowlisted fields even when producers attach sensitive extras', async () => {
    const api = engine();
    await api.beginDocument(1, 'document-a');
    const value = {
      ...input({ stage: 'http', statusClass: '4xx' }),
      url: 'https://secret.invalid/?token=PRIVATE',
      accountId: 'PRIVATE_ACCOUNT',
      evidence: { stage: 'http', statusClass: '4xx', response: 'PRIVATE_BODY' } as const,
    };
    await api.recordDestination(value);
    expect(await api.inspectDestination(1)).toEqual([
      { destinationId: 'trakt', observedAt: NOW, evidence: { stage: 'http', statusClass: '4xx' } },
    ]);
    expect(JSON.stringify(await rows('meta'))).not.toContain('PRIVATE');
  });

  it('rejects stale document generations and does not leak between tabs', async () => {
    const api = engine();
    await api.beginDocument(1, 'document-a');
    await api.beginDocument(1, 'document-b');
    expect(await api.recordDestination(input({ stage: 'settlement', outcome: 'ok' }))).toBe(false);
    expect(await api.inspectDestination(1)).toEqual([]);
    expect(await api.inspectDestination(2)).toEqual([]);
  });

  it('retains at most 32 decisions per tab and expires them', async () => {
    const api = engine();
    await api.beginDocument(1, 'document-a');
    for (let i = 0; i < 40; i++) {
      clock++;
      await api.recordDestination({
        ...input({ stage: 'settlement', outcome: 'ok' }),
        observedAt: clock,
      });
    }
    expect(await api.inspectDestination(1)).toHaveLength(32);
    clock += 31 * 60_000;
    expect(await api.inspectDestination(1)).toEqual([]);
  });

  it('rejects destination IDs with Unicode noncharacters', async () => {
    const api = engine();
    await api.beginDocument(1, 'document-a');
    expect(
      await api.recordDestination({
        ...input({ stage: 'settlement', outcome: 'ok' }),
        destinationId: 'trakt' + String.fromCodePoint(65535),
      }),
    ).toBe(false);
    expect(await api.inspectDestination(1)).toEqual([]);
  });
});
