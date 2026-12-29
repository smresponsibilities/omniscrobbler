import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MediaKind, ScrobbleEvent, TrackerSession } from '../../types';
import { archivedReceiptRecord } from '../ledger/backfill-records';
import { LedgerDatabase } from '../ledger/database';
import { Ledger, type LedgerJob, type LedgerReceipt } from '../ledger/ledger';
import type {
  AnalyticsOptions,
  ExportSink,
  PortableOccurrence,
  StreamManifest,
  StreamOptions,
  StreamRecord,
  StreamFormat,
  StreamingImplementation,
} from './streaming-contract';

const implementations = import.meta.glob<StreamingImplementation>('./streaming.ts', {
  eager: true,
});

function implementation(): StreamingImplementation {
  const module = implementations['./streaming.ts'];
  if (!module) throw new Error('CS-101 red-first: missing streaming.ts');
  return module;
}

const NOW = Date.UTC(2026, 11, 4, 12);
const DAY = 86_400_000;
let database: LedgerDatabase;
let ledger: Ledger;

function occurrence(
  id: string,
  kind: MediaKind = 'movie',
  createdAt = NOW,
  title = 'Fixture title',
): ScrobbleEvent {
  return {
    id,
    createdAt,
    state: {
      connectorId: 'fixture',
      kind,
      rawTitle: title,
      url: 'https://media.invalid/watch?token=PRIVATE_QUERY#PRIVATE_FRAGMENT',
      capturedAt: createdAt,
      paused: false,
      progress: 1,
    },
    status: 'sent',
    attempts: 0,
    delivered: {},
  };
}

function receipt(
  eventId: string,
  backendId: string,
  outcome: LedgerReceipt['outcome'] = 'ok',
  accountId: string | undefined = 'private-account-a',
): LedgerReceipt {
  return {
    eventId,
    backendId,
    accountId,
    outcome,
    outcomeAt: NOW,
    attempts: 1,
    claimToken: 'PRIVATE_CLAIM',
    lastError: 'PRIVATE_ERROR https://hook.invalid/secret',
  };
}

function job(
  eventId: string,
  backendId: string,
  status: LedgerJob['status'] = 'pending',
): LedgerJob {
  return {
    eventId,
    backendId,
    accountId: 'private-account-a',
    status,
    attempts: 1,
    nextAttemptAt: NOW,
    lastError: 'PRIVATE_JOB_ERROR',
  };
}

async function seed(
  events: readonly ScrobbleEvent[],
  receipts: readonly LedgerReceipt[] = [],
  jobs: readonly LedgerJob[] = [],
  archives: readonly LedgerReceipt[] = [],
): Promise<void> {
  await database.transact(['events', 'receipts', 'queue', 'meta'], 'readwrite', (tx, finish) => {
    for (const event of events) tx.objectStore('events').add(event);
    for (const row of receipts) tx.objectStore('receipts').add(row);
    for (const row of jobs) tx.objectStore('queue').add(row);
    for (const row of archives) tx.objectStore('meta').add(archivedReceiptRecord(row));
    finish(undefined);
  });
}

async function seedLarge(count = 25_001): Promise<void> {
  for (let start = 0; start < count; start += 1000) {
    await seed(
      Array.from({ length: Math.min(1000, count - start) }, (_, index) =>
        occurrence(String(start + index).padStart(6, '0')),
      ),
    );
  }
}

async function collect(options?: StreamOptions) {
  const rows: PortableOccurrence[] = [];
  let manifest: StreamManifest | undefined;
  for await (const record of implementation().streamOccurrences(database, options)) {
    expect(manifest).toBeUndefined();
    if (record.type === 'occurrence') rows.push(record.value);
    else manifest = record.manifest;
  }
  expect(manifest).toBeDefined();
  return { rows, manifest };
}

function outputSink() {
  const chunks: Uint8Array[] = [];
  const sink: ExportSink = {
    write: vi.fn(async (chunk: Uint8Array) => {
      chunks.push(chunk.slice());
    }),
    commit: vi.fn(async (_manifest: StreamManifest) => {}),
    abort: vi.fn(async () => {
      chunks.length = 0;
    }),
  };
  return {
    sink,
    chunks,
    text: () =>
      chunks.map((chunk) => new TextDecoder('utf-8', { fatal: true }).decode(chunk)).join(''),
  };
}

async function exported(format: StreamFormat, options?: StreamOptions) {
  const output = outputSink();
  const manifest = await implementation().exportHistory(database, format, output.sink, options);
  expect(output.sink.commit).toHaveBeenCalledExactlyOnceWith(manifest);
  expect(output.sink.abort).not.toHaveBeenCalled();
  return { ...output, manifest };
}

function analytics(options: Partial<AnalyticsOptions> = {}) {
  return implementation().analyzeHistory(database, {
    asOf: NOW,
    days: 7,
    weeks: 2,
    months: 2,
    topLimit: 8,
    pageSize: 2,
    ...options,
  });
}

beforeEach(async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      throw new Error('Unexpected network request');
    }),
  );
  database = new LedgerDatabase(indexedDB);
  ledger = new Ledger(database);
  await ledger.migrate(async () => ({}));
  // Fail explicitly before any negative assertion can mistake a missing module for rejection.
  implementation();
});

afterEach(() => {
  database.close();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('CS-101 indexed streaming and snapshot integrity', () => {
  it('returns one terminal zero-count manifest for empty history', async () => {
    expect(await collect()).toEqual({
      rows: [],
      manifest: { schemaVersion: 1, occurrenceCount: 0, deliveryCount: 0, skippedMalformed: 0 },
    });
  });

  it('orders equal timestamps by ID and never loses cursor boundary rows', async () => {
    await seed([occurrence('z'), occurrence('a'), occurrence('m'), occurrence('b')]);
    const result = await collect({ pageSize: 1 });
    expect(result.rows.map((row) => row.id)).toEqual(['a', 'b', 'm', 'z']);
    expect(result.manifest?.occurrenceCount).toBe(4);
  });

  it('streams past 25,000 occurrences without a global getAll or snapshot', async () => {
    await seedLarge();
    const cursors = vi.spyOn(IDBIndex.prototype, 'openCursor');
    const all = vi.spyOn(IDBObjectStore.prototype, 'getAll');
    const legacy = vi.spyOn(Ledger.prototype, 'historySnapshot');
    const result = await collect({ pageSize: 257 });
    expect(result.rows).toHaveLength(25_001);
    expect(new Set(result.rows.map((row) => row.id)).size).toBe(25_001);
    expect(result.rows[0]?.id).toBe('000000');
    expect(result.rows.at(-1)?.id).toBe('025000');
    expect(result.manifest?.occurrenceCount).toBe(25_001);
    expect(cursors.mock.calls.length).toBeGreaterThan(97);
    expect(all).not.toHaveBeenCalled();
    expect(legacy).not.toHaveBeenCalled();
  }, 120_000);

  it('does not issue per-record delivery cursors when the fenced evidence stores are empty', async () => {
    await seed([occurrence('a'), occurrence('b'), occurrence('c')]);
    const receiptAndQueueCursors = vi.spyOn(IDBIndex.prototype, 'openCursor');
    const archivedCursors = vi.spyOn(IDBObjectStore.prototype, 'openCursor');
    expect((await collect({ pageSize: 2 })).rows.map((row) => [row.id, row.deliveries])).toEqual([
      ['a', []],
      ['b', []],
      ['c', []],
    ]);
    expect(receiptAndQueueCursors).toHaveBeenCalledTimes(2); // Event page cursors only.
    expect(archivedCursors).not.toHaveBeenCalled();
    expect((await analytics()).activeOccurrences).toBe(3);
  });

  it('releases readonly transactions before yielding to a slow consumer', async () => {
    await seed([occurrence('a'), occurrence('b')]);
    const stream = implementation().streamOccurrences(database, { pageSize: 1 });
    const iterator = stream[Symbol.asyncIterator]();
    try {
      expect((await iterator.next()).done).toBe(false);
      // A writer must complete while the consumer is suspended between pages.
      expect(await ledger.importHistory([occurrence('later')])).toBe(1);
    } finally {
      await iterator.return?.();
    }
  });

  it('rejects revision drift instead of returning a mixed successful snapshot', async () => {
    await seed([occurrence('a'), occurrence('b')]);
    const iterator = implementation()
      .streamOccurrences(database, { pageSize: 1 })
      [Symbol.asyncIterator]();
    try {
      expect((await iterator.next()).done).toBe(false);
      await ledger.importHistory([occurrence('new')]);
      await expect(iterator.next()).rejects.toThrow();
    } finally {
      await iterator.return?.();
    }
  });

  function heartbeat(event: ScrobbleEvent, time: number, paused: boolean): TrackerSession {
    return {
      connectorId: event.state.connectorId,
      kind: event.state.kind,
      url: event.state.url,
      rawTitle: event.state.rawTitle,
      bestProgress: 0.5,
      startedAt: NOW,
      lastSeenAt: time,
      scrobbled: false,
      occurrenceId: event.id,
      lastPaused: paused,
    };
  }

  function pendingStart(): ScrobbleEvent {
    const ordinary = occurrence('b');
    return { ...ordinary, status: 'pending', startedOnly: true, resolutionPending: false };
  }

  it('keeps a slow stream consistent across routine committed and sub-threshold checkpoints', async () => {
    const start = pendingStart();
    await seed([occurrence('a'), start]);
    const iterator = implementation()
      .streamOccurrences(database, { pageSize: 1 })
      [Symbol.asyncIterator]();
    try {
      expect((await iterator.next()).value).toMatchObject({
        type: 'occurrence',
        value: { id: 'a' },
      });
      expect(
        await ledger.changeSessions((sessions) => ({
          sessions: { ...sessions, active: heartbeat(start, NOW + 500, false) },
        })),
      ).toBe(true);
      expect(
        await ledger.changeSessions((sessions) => ({
          sessions: { ...sessions, active: heartbeat(start, NOW + 1000, false) },
          checkpoint: {
            ...start,
            state: { ...start.state, progress: 0.5, capturedAt: NOW + 1000 },
          },
        })),
      ).toBe(true);
      expect((await iterator.next()).value).toMatchObject({
        type: 'occurrence',
        value: { id: 'b', progress: 1, startedOnly: true },
      });
      expect((await iterator.next()).value).toMatchObject({
        type: 'complete',
        manifest: { occurrenceCount: 2 },
      });
      expect((await iterator.next()).done).toBe(true);
      expect((await ledger.sessionSnapshot()).active?.lastSeenAt).toBe(NOW + 1000);
      expect(await ledger.getEvent('b')).toEqual(start);
    } finally {
      await iterator.return?.();
    }
  });

  it('rejects a visible checkpoint change even if followed by another session-only commit', async () => {
    const start = pendingStart();
    await seed([occurrence('a'), start]);
    const iterator = implementation()
      .streamOccurrences(database, { pageSize: 1 })
      [Symbol.asyncIterator]();
    try {
      expect((await iterator.next()).done).toBe(false);
      await ledger.changeSessions((sessions) => ({
        sessions: { ...sessions, active: heartbeat(start, NOW + 1000, false) },
      }));
      await ledger.changeSessions((sessions) => ({
        sessions: { ...sessions, active: heartbeat(start, NOW + 2000, true) },
        checkpoint: { ...start, state: { ...start.state, capturedAt: NOW + 2000, paused: true } },
      }));
      await ledger.changeSessions((sessions) => ({
        sessions: { ...sessions, active: heartbeat(start, NOW + 3000, true) },
      }));
      await expect(iterator.next()).rejects.toThrow('History changed');
      expect((await ledger.getEvent('b'))?.state.paused).toBe(true);
    } finally {
      await iterator.return?.();
    }
  });

  it('does not trust a session hint after a legacy writer changed the global revision or delivery data', async () => {
    const start = pendingStart();
    const queued = occurrence('queued');
    await seed(
      [occurrence('a'), start, { ...queued, status: 'queued' }],
      [],
      [job('queued', 'trakt')],
    );
    const hint = () =>
      ledger.changeSessions((sessions) => ({
        sessions: {
          ...sessions,
          active: heartbeat(start, (sessions.active?.lastSeenAt ?? NOW) + 500, false),
        },
      }));
    await hint();
    const iterator = implementation()
      .streamOccurrences(database, { pageSize: 1 })
      [Symbol.asyncIterator]();
    try {
      expect((await iterator.next()).done).toBe(false);
      expect(
        await ledger.claim('queued', 'trakt', 'fixture-claim', NOW, false, 'private-account-a'),
      ).toBe(true);
      await hint();
      await expect(iterator.next()).rejects.toThrow('History changed');
      const later = await collect({ filter: { destinationId: 'trakt' } });
      expect(later.rows).toMatchObject([
        { id: 'queued', deliveries: [{ destinationId: 'trakt', status: 'uncertain' }] },
      ]);
    } finally {
      await iterator.return?.();
    }
  });

  it('does not mutate source history or receipts', async () => {
    const original = occurrence('a');
    await seed([original], [receipt('a', 'trakt')]);
    const revision = await ledger.historyCount();
    await collect();
    expect(await ledger.historyCount()).toBe(revision);
    expect(await ledger.getEvent('a')).toEqual(original);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('counts malformed records explicitly without emitting them', async () => {
    await seed([
      occurrence('valid'),
      { ...occurrence('bad'), state: { ...occurrence('bad').state, progress: NaN } },
    ]);
    const result = await collect();
    expect(result.rows.map((row) => row.id)).toEqual(['valid']);
    expect(result.manifest).toMatchObject({ occurrenceCount: 1, skippedMalformed: 1 });
  });

  it.each([0, 1001, 1.5])('rejects invalid page size %s', async (pageSize) => {
    await expect(collect({ pageSize })).rejects.toThrow();
  });
});

describe('CS-101 filters and account-scoped delivery evidence', () => {
  it('intersects inclusive date and media-kind filters', async () => {
    await seed([
      occurrence('early', 'movie', NOW - 2 * DAY),
      occurrence('first', 'anime', NOW - DAY),
      occurrence('middle', 'movie', NOW - DAY),
      occurrence('last', 'anime'),
      occurrence('late', 'anime', NOW + 1),
    ]);
    const result = await collect({ filter: { since: NOW - DAY, until: NOW, kinds: ['anime'] } });
    expect(result.rows.map((row) => row.id)).toEqual(['first', 'last']);
    expect(result.manifest?.occurrenceCount).toBe(2);
  });

  it('filters by actual destination evidence, not a stale event projection', async () => {
    await seed(
      [occurrence('a'), { ...occurrence('b'), delivered: { trakt: 'ok' } }],
      [receipt('a', 'trakt')],
    );
    const result = await collect({ filter: { destinationId: 'trakt' } });
    expect(result.rows.map((row) => row.id)).toEqual(['a']);
  });

  it('includes archived account receipts and excludes other accounts', async () => {
    await seed(
      [occurrence('a'), occurrence('b')],
      [
        receipt('a', 'trakt', 'failed', 'other-account'),
        receipt('b', 'trakt', 'ok', 'other-account'),
      ],
      [],
      [receipt('a', 'trakt')],
    );
    const result = await collect({
      filter: { destinationId: 'trakt', accountId: 'private-account-a' },
    });
    expect(result.rows.map((row) => row.id)).toEqual(['a']);
    expect(result.rows[0]?.deliveries).toEqual([
      { destinationId: 'trakt', status: 'delivered', outcomeAt: NOW },
    ]);
    expect(result.manifest?.deliveryCount).toBe(1);
  });

  it('counts multiple destination receipts without duplicating an occurrence', async () => {
    await seed([occurrence('a')], [receipt('a', 'trakt'), receipt('a', 'simkl', 'uncertain')]);
    const result = await collect();
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]?.deliveries).toHaveLength(2);
    expect(result.manifest).toMatchObject({ occurrenceCount: 1, deliveryCount: 2 });
  });

  it('normalizes inflight evidence conservatively and pending separately', async () => {
    await seed([occurrence('a')], [], [job('a', 'trakt', 'inflight'), job('a', 'simkl')]);
    expect((await collect()).rows[0]?.deliveries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ destinationId: 'trakt', status: 'uncertain' }),
        expect.objectContaining({ destinationId: 'simkl', status: 'pending' }),
      ]),
    );
  });

  it('never attributes an unbound receipt to a named account', async () => {
    await seed([occurrence('a')], [{ ...receipt('a', 'trakt'), accountId: undefined }]);
    const result = await collect({
      filter: { destinationId: 'trakt', accountId: 'private-account-a' },
    });
    expect(result.rows).toEqual([]);
  });

  it('rejects account filters without destination and reversed date bounds', async () => {
    await expect(collect({ filter: { accountId: 'private-account-a' } })).rejects.toThrow();
    await expect(collect({ filter: { since: NOW, until: NOW - 1 } })).rejects.toThrow();
  });
});

describe('CS-101 portable UTF-8 exports', () => {
  it('emits deterministic NDJSON records and a terminal manifest', async () => {
    await seed([occurrence('b'), occurrence('a')]);
    const first = await exported('ndjson', { pageSize: 1 });
    const second = await exported('ndjson', { pageSize: 2 });
    expect(first.text()).toBe(second.text());
    const records = first
      .text()
      .trimEnd()
      .split('\n')
      .map((line) => JSON.parse(line) as StreamRecord);
    expect(records.map((record) => record.type)).toEqual(['occurrence', 'occurrence', 'complete']);
    expect(records.at(-1)).toEqual({ type: 'complete', manifest: first.manifest });
  });

  it('emits one valid JSON object with ordered occurrences and exact manifest', async () => {
    await seed([occurrence('b'), occurrence('a')]);
    const result = await exported('json', { pageSize: 1 });
    expect(JSON.parse(result.text())).toMatchObject({
      occurrences: [{ id: 'a' }, { id: 'b' }],
      manifest: { schemaVersion: 1, occurrenceCount: 2, deliveryCount: 0, skippedMalformed: 0 },
    });
    expect(result.chunks.length).toBeGreaterThan(1);
  });

  it('writes empty valid JSON and a CSV header without fake data rows', async () => {
    expect(JSON.parse((await exported('json')).text())).toMatchObject({ occurrences: [] });
    const csv = await exported('csv');
    expect(csv.text()).toBe(
      'id,created_at,kind,title,url,creator,season,episode,chapter,volume,progress,started_only,deliveries\r\n',
    );
    expect(csv.manifest.occurrenceCount).toBe(0);
  });

  it('uses CRLF and RFC 4180 escaping for quoted multiline text', async () => {
    await seed([occurrence('a', 'novel', NOW, 'A,"B"\nC')]);
    const result = await exported('csv');
    expect(result.text()).toContain('"A,""B""\nC"');
    expect(result.text()).toMatch(/\r\n$/);
    expect(result.manifest.occurrenceCount).toBe(1);
  });

  it.each(['=SUM(1,2)', '+1', '-1', '@SUM(1)', '\ttext', '\rtext', '  =1'])(
    'neutralizes formula-capable string cell %j',
    async (title) => {
      await seed([occurrence('a', 'movie', NOW, title)]);
      const result = await exported('csv');
      expect(result.text()).toContain("'" + title);
    },
  );

  it('preserves multilingual text and replaces noncharacters and lone surrogates', async () => {
    const invalid = String.fromCodePoint(65535, 64976, 131071) + String.fromCharCode(55296);
    await seed([occurrence('a', 'novel', NOW, '日本語 हिंदी 😀' + invalid)]);
    const result = await exported('ndjson');
    expect(result.text()).toContain('日本語 हिंदी 😀' + '\uFFFD'.repeat(4));
    for (const code of [65535, 64976, 131071]) {
      expect(result.text()).not.toContain(String.fromCodePoint(code));
    }
  });

  it.each(['ndjson', 'json', 'csv'] as const)(
    'keeps reviewed media identity and never coalesces IDs in %s',
    async (format) => {
      const stable = 'fixture-' + String.fromCharCode(0xfffd);
      const invalid = 'fixture-' + String.fromCharCode(0xd800);
      const base = 'https://www.webtoons.com/en/fantasy/fixture/ep-2/viewer';
      const comic = occurrence(stable, 'manga');
      const unknown = occurrence('ambiguous', 'manga');
      await seed([
        {
          ...comic,
          state: {
            ...comic.state,
            url: base + '?title_no=0012&episode_no=02&token=PRIVATE_QUERY#PRIVATE_HASH',
          },
        },
        {
          ...unknown,
          state: { ...unknown.state, url: base + '?title_no=12&episode_no=2&episode_no=3' },
        },
        occurrence(invalid, 'manga', NOW, 'Must not be published under a different ID'),
      ]);
      const result = await exported(format);
      expect(result.manifest).toMatchObject({ occurrenceCount: 2, skippedMalformed: 1 });
      expect(result.text()).toContain(base + '?title_no=12&episode_no=2');
      expect(result.text()).not.toContain('PRIVATE_');
      expect(result.text()).not.toContain('episode_no=3');
      expect(result.text()).not.toContain('Must not be published under a different ID');
      expect(result.text().split(stable)).toHaveLength(2);
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it.each(['ndjson', 'json', 'csv'] as const)('scrubs private data from %s', async (format) => {
    const original = occurrence('a');
    await seed(
      [
        {
          ...original,
          state: {
            ...original.state,
            url: 'https://PRIVATE_USER:PRIVATE_PASS@media.invalid/watch?token=PRIVATE_QUERY#PRIVATE_FRAGMENT',
          },
          lastError: 'PRIVATE_EVENT_ERROR',
          backendRetry: { trakt: { attempts: 7, lastError: 'PRIVATE_RETRY_ERROR' } },
        },
      ],
      [receipt('a', 'trakt')],
      [job('a', 'simkl')],
    );
    const result = await exported(format);
    for (const secret of [
      'PRIVATE_',
      'private-account-a',
      'hook.invalid',
      'backendRetry',
      'claimToken',
    ]) {
      expect(result.text()).not.toContain(secret);
    }
    expect(result.text()).toContain('https://media.invalid/watch');
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('CS-101 single-pass exact analytics', () => {
  it('counts all five kinds and each occurrence exactly once', async () => {
    const kinds: MediaKind[] = ['movie', 'show', 'anime', 'manga', 'novel'];
    await seed(
      kinds.map((kind) => occurrence(kind, kind)),
      [receipt('movie', 'trakt'), receipt('movie', 'simkl')],
    );
    const result = await analytics();
    expect(result.totalOccurrences).toBe(5);
    expect(result.byKind).toEqual({ movie: 1, show: 1, anime: 1, manga: 1, novel: 1 });
    expect(result.activeOccurrences).toBe(5);
  });

  it('counts all delivery statuses by destination including archives', async () => {
    await seed(
      ['a', 'b', 'c', 'd'].map((id) => occurrence(id)),
      [receipt('a', 'trakt'), receipt('b', 'trakt', 'uncertain'), receipt('c', 'trakt', 'failed')],
      [job('d', 'trakt')],
      [receipt('a', 'trakt', 'ok', 'other-account')],
    );
    const result = await analytics();
    expect(result.totalOccurrences).toBe(4);
    expect(result.byDestination.trakt).toEqual({
      delivered: 2,
      uncertain: 1,
      failed: 1,
      pending: 1,
    });
  });

  it('computes UTC buckets and streaks with zero-filled windows', async () => {
    await seed([
      occurrence('a', 'movie', NOW - 4 * DAY),
      occurrence('b', 'movie', NOW - 3 * DAY),
      occurrence('c', 'movie', NOW - DAY),
      occurrence('d'),
      occurrence('e'),
    ]);
    const result = await analytics();
    expect(result.daily.map((row) => row.count)).toEqual([0, 0, 1, 1, 0, 1, 2]);
    expect(result.weekly).toHaveLength(2);
    expect(result.monthly).toHaveLength(2);
    expect(result.currentStreak).toBe(2);
    expect(result.longestStreak).toBe(2);
  });

  it('excludes cancelled, unresolved and confirmation rows only from activity', async () => {
    await seed([
      occurrence('a'),
      { ...occurrence('b'), status: 'failed', lastError: 'Cancelled by user' },
      { ...occurrence('c'), status: 'needs-confirmation' },
      { ...occurrence('d'), resolutionPending: true },
    ]);
    const result = await analytics();
    expect(result.totalOccurrences).toBe(4);
    expect(result.activeOccurrences).toBe(1);
    expect(result.daily.at(-1)?.count).toBe(1);
  });

  it('exports a started record without counting it as completed activity', async () => {
    const row = occurrence('started');
    row.status = 'pending';
    row.startedOnly = true;
    row.state.progress = 0;
    await seed([row]);
    expect(JSON.parse((await exported('json')).text()).occurrences[0]).toMatchObject({
      id: row.id,
      startedOnly: true,
      progress: 0,
    });
    expect((await analytics({ topLimit: 2 })).activeOccurrences).toBe(0);
  });

  it('ranks explicitly corrected titles without overwriting captured evidence', async () => {
    const row = occurrence('a', 'movie', NOW, 'Captured title');
    row.corrected = true;
    row.resolved = {
      kind: 'movie',
      title: 'Corrected title',
      ids: {},
      confidence: 1,
      source: 'user',
    };
    await seed([row]);
    expect((await analytics({ topLimit: 2 })).topTitles).toEqual([
      { title: 'Corrected title', count: 1 },
    ]);
    expect((await ledger.getEvent('a'))?.state.rawTitle).toBe('Captured title');
  });

  it('ranks titles deterministically with exact counts', async () => {
    await seed([
      occurrence('a', 'movie', NOW, 'Zebra'),
      occurrence('b', 'movie', NOW, 'Alpha'),
      occurrence('c', 'movie', NOW, 'Zebra'),
      occurrence('d', 'movie', NOW, 'Beta'),
    ]);
    expect((await analytics({ topLimit: 2 })).topTitles).toEqual([
      { title: 'Zebra', count: 2 },
      { title: 'Alpha', count: 1 },
    ]);
  });

  it('registers overflow scratch for crash recovery without weakening deterministic counts', async () => {
    await seed(
      Array.from({ length: 540 }, (_, i) =>
        occurrence(String(i), 'movie', NOW, i < 8 ? 'Overflow favourite' : 'Other title ' + i),
      ),
    );
    const deleteDatabase = vi.spyOn(indexedDB, 'deleteDatabase');
    const schemaWrites = vi.spyOn(IDBObjectStore.prototype, 'put');
    const result = await analytics({ pageSize: 100 });
    expect(result.topTitles[0]).toEqual({ title: 'Overflow favourite', count: 8 });
    const deletions = deleteDatabase.mock.calls.map(([name]) => name);
    expect(deletions).toHaveLength(1);
    expect(deletions[0]).toMatch(/^omniscrobbler-cs104-scratch-[a-f0-9-]{36}$/);
    const lease = 'cs-104:scratch:' + deletions[0];
    expect(schemaWrites.mock.calls.some(([row]) => row.key === lease && row.deleting)).toBe(true);
    expect((await indexedDB.databases()).some(({ name }) => name === deletions[0])).toBe(false);
    await database
      .transact(['meta'], 'readonly', (tx, finish) => {
        const req = tx.objectStore('meta').get(lease);
        req.onsuccess = () => finish(req.result);
      })
      .then((row) => expect(row).toBeUndefined());
  });

  it('counts beyond 25,000 without calling the legacy statistics sample', async () => {
    await seedLarge();
    const sample = vi.spyOn(Ledger.prototype, 'statisticsSample');
    const result = await analytics({ pageSize: 500 });
    expect(result.totalOccurrences).toBe(25_001);
    expect(result.activeOccurrences).toBe(25_001);
    expect(result.topTitles).toEqual([{ title: 'Fixture title', count: 25_001 }]);
    expect(sample).not.toHaveBeenCalled();
  }, 120_000);
});

describe('CS-101 cancellation and staged publication', () => {
  it('rejects an already aborted request without publishing', async () => {
    const controller = new AbortController();
    controller.abort();
    const output = outputSink();
    await expect(
      implementation().exportHistory(database, 'json', output.sink, { signal: controller.signal }),
    ).rejects.toThrow();
    expect(output.sink.commit).not.toHaveBeenCalled();
    expect(output.chunks).toEqual([]);
  });

  it('aborts an iterator mid-stream and releases the ledger for subsequent writes', async () => {
    await seed([occurrence('a'), occurrence('b')]);
    const controller = new AbortController();
    const iterator = implementation()
      .streamOccurrences(database, {
        pageSize: 1,
        signal: controller.signal,
      })
      [Symbol.asyncIterator]();
    try {
      expect((await iterator.next()).done).toBe(false);
      controller.abort();
      await expect(iterator.next()).rejects.toThrow();
    } finally {
      await iterator.return?.();
    }
    expect(await ledger.importHistory([occurrence('new')])).toBe(1);
  });

  it('aborts staged bytes and never commits after sink failure', async () => {
    await seed([occurrence('a'), occurrence('b')]);
    const output = outputSink();
    vi.mocked(output.sink.write).mockRejectedValueOnce(new Error('Quota exceeded'));
    await expect(implementation().exportHistory(database, 'json', output.sink)).rejects.toThrow();
    expect(output.sink.abort).toHaveBeenCalledTimes(1);
    expect(output.sink.commit).not.toHaveBeenCalled();
  });

  it('honors cancellation triggered by a successful sink write', async () => {
    await seed([occurrence('a'), occurrence('b')]);
    const controller = new AbortController();
    const output = outputSink();
    vi.mocked(output.sink.write).mockImplementation(async () => controller.abort());
    await expect(
      implementation().exportHistory(database, 'ndjson', output.sink, {
        pageSize: 1,
        signal: controller.signal,
      }),
    ).rejects.toThrow();
    expect(output.sink.abort).toHaveBeenCalledTimes(1);
    expect(output.sink.commit).not.toHaveBeenCalled();
  });

  it('rejects an export if the ledger changes while a sink is awaited', async () => {
    await seed([occurrence('a'), occurrence('b')]);
    const output = outputSink();
    vi.mocked(output.sink.write).mockImplementationOnce(async () => {
      await ledger.importHistory([occurrence('new')]);
    });
    await expect(
      implementation().exportHistory(database, 'csv', output.sink, { pageSize: 1 }),
    ).rejects.toThrow();
    expect(output.sink.abort).toHaveBeenCalledTimes(1);
    expect(output.sink.commit).not.toHaveBeenCalled();
  });

  it('rejects analytics cancellation instead of reporting partial totals', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(analytics({ signal: controller.signal })).rejects.toThrow();
  });
});
