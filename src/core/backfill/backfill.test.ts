import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MediaKind, ScrobbleEvent } from '../../types';
import type {
  BackfillImplementation,
  BackfillRequest,
  IdentityEvidence,
  MediaIdentifier,
} from './backfill-contract';
import type { LedgerReceipt } from '../ledger/ledger';
import { Ledger } from '../ledger/ledger';
import { LedgerDatabase, readRequest, type LedgerStore } from '../ledger/database';

const { store, consent } = vi.hoisted(() => ({
  store: new Map<string, unknown>(),
  consent: vi.fn(async (_feature: string) => true),
}));

vi.mock('wxt/browser', async () => ({
  browser: {
    storage: (await import('../../test/fake-storage')).fakeStorage(store),
    permissions: { contains: async () => true },
  },
}));

vi.mock('../data-consent', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../data-consent')>()),
  hasDataConsent: consent,
}));

import { registry } from '../../backends';
import { applicationLedger } from '../ledger/runtime';
import { drain } from '../queue';

// No production implementation in this commit. The future module must satisfy this contract.
// Keep these assertions executable, not skipped or marked as expected failures.
const implementations = import.meta.glob<BackfillImplementation>('./engine.ts', { eager: true });

function implementation(): BackfillImplementation {
  const module = implementations['./engine.ts'];
  if (!module) throw new Error('CS-100 red-first: missing backfill engine.ts');
  return module;
}

const NOW = 1_800_000_000_000;
const ACCOUNT = 'fixture-account-a';
const OTHER_ACCOUNT = 'fixture-account-b';
const ENDPOINT = 'https://fixture.invalid/scrobble';
let clock: number;
let database: LedgerDatabase;
let ledger: Ledger;

function destination(id: string) {
  const adapter = registry.find((entry) => entry.id === id);
  if (!adapter) throw new Error(`Missing registered destination: ${id}`);
  return adapter;
}

function engine() {
  return implementation().createBackfillEngine({
    ledger,
    database,
    destinations: registry,
    now: () => clock,
  });
}

function request(id = 'webhook', accountId = ACCOUNT): BackfillRequest {
  return {
    target: { destinationId: id, accountId },
    cutoff: NOW,
    pageSize: 2,
    pacingMs: 1000,
  };
}

type Ids = NonNullable<ScrobbleEvent['resolved']>['ids'];

function occurrence(id: string, kind: MediaKind = 'movie', ids: Ids = { tmdb: 42 }): ScrobbleEvent {
  return {
    id,
    createdAt: NOW,
    state: {
      connectorId: 'fixture',
      kind,
      url: 'https://media.invalid/watch?token=PRIVATE_QUERY#PRIVATE_FRAGMENT',
      rawTitle: 'Fixture title',
      season: 1,
      episode: 2,
      progress: 1,
      paused: false,
      capturedAt: NOW,
    },
    resolved: {
      kind,
      title: 'Fixture title',
      ids,
      confidence: 1,
      source: 'user',
    },
    status: 'pending',
    attempts: 0,
    delivered: {},
  };
}

async function fingerprint(url: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(new URL(url).href));
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function configure(id = 'webhook', accountId = ACCOUNT) {
  const adapter = destination(id);
  const url =
    adapter.fixedEndpoint ?? (id === 'ryot' ? 'https://ryot.invalid/backend/graphql' : ENDPOINT);
  store.set(`backends:${id}`, {
    accountId,
    url,
    token: 'fixture-token',
    accessToken: 'fixture-token',
    expiresAt: NOW + 86_400_000,
    userId: 'fixture-user',
    approvedEndpointFingerprint: await fingerprint(url),
  });
}

async function seed(events: readonly ScrobbleEvent[], receipts: readonly LedgerReceipt[] = []) {
  await database.transact(['events', 'receipts'], 'readwrite', (tx, finish) => {
    for (const event of events) tx.objectStore('events').add(event);
    for (const receipt of receipts) tx.objectStore('receipts').add(receipt);
    finish(undefined);
  });
}

function rows<T>(name: LedgerStore): Promise<T[]> {
  return database.transact([name], 'readonly', (tx, finish) => {
    readRequest(tx, tx.objectStore(name).getAll(), (values) => finish(values as T[]));
  });
}

async function snapshot() {
  return Promise.all(
    (['events', 'queue', 'receipts', 'meta', 'works', 'units', 'revisions'] as const).map((name) =>
      rows(name),
    ),
  );
}

function receipt(
  eventId: string,
  backendId: string,
  accountId: string | undefined,
  outcome: LedgerReceipt['outcome'] = 'ok',
): LedgerReceipt {
  return { eventId, backendId, accountId, outcome, outcomeAt: NOW, attempts: 1 };
}

function evidence(
  identifiers: readonly MediaIdentifier[],
  kind: MediaKind = 'movie',
): IdentityEvidence {
  return { kind, identifiers, provenance: 'verified-provider' };
}

async function start(id = 'webhook') {
  const runner = engine();
  const input = request(id);
  const run = await runner.start(input, await runner.preview(input));
  return { runner, run };
}

beforeEach(async () => {
  store.clear();
  consent.mockReset();
  consent.mockResolvedValue(true);
  clock = NOW;
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      throw new Error('Unexpected network request in CS-100 fixture');
    }),
  );
  ledger = await applicationLedger();
  database = new LedgerDatabase(indexedDB);
});

afterEach(() => {
  database.close();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const identifiers: readonly MediaIdentifier[] = [
  { namespace: 'tmdb', value: 42 },
  { namespace: 'imdb', value: 'tt0000042' },
  { namespace: 'tvdb', value: 42 },
  { namespace: 'mal', value: 42 },
  { namespace: 'anilist', value: 42 },
  { namespace: 'kitsu', value: 42 },
  { namespace: 'isbn', value: '9780306406157' },
  { namespace: 'neodb', value: 'AbCdEf1234567890123456', scope: 'https://neodb.invalid' },
  { namespace: 'hardcover', value: 42 },
  { namespace: 'trakt', value: 42 },
  { namespace: 'simkl', value: 42 },
];

describe('CS-100 canonical identity graph', () => {
  it.each(identifiers)('normalizes $namespace losslessly', (identifier) => {
    const kind =
      identifier.namespace === 'isbn' || identifier.namespace === 'hardcover'
        ? 'novel'
        : ['mal', 'anilist', 'kitsu'].includes(identifier.namespace)
          ? 'anime'
          : identifier.namespace === 'tvdb'
            ? 'show'
            : 'movie';
    const graph = implementation().createMediaIdGraph([evidence([identifier], kind)]);
    const result = graph.lookup(kind, [identifier], [identifier.namespace]);
    expect(result.status).toBe('resolved');
    if (result.status !== 'resolved') throw new Error('Identity not resolved');
    expect(result.identifiers).toContainEqual({
      ...identifier,
      value: String(identifier.value),
    });
  });

  it('resolves only an explicitly evidenced cross-provider edge', () => {
    const tmdb = { namespace: 'tmdb', value: 42 } as const;
    const imdb = { namespace: 'imdb', value: 'tt0000042' } as const;
    const graph = implementation().createMediaIdGraph([evidence([tmdb, imdb])]);
    expect(graph.lookup('movie', [tmdb], ['imdb'])).toMatchObject({
      status: 'resolved',
      identifiers: expect.arrayContaining([imdb]),
    });
  });

  it('refuses contradictory edges even when one identifier matches', () => {
    const imdb = { namespace: 'imdb', value: 'tt0000042' } as const;
    const graph = implementation().createMediaIdGraph([
      evidence([imdb, { namespace: 'tmdb', value: 42 }]),
      evidence([imdb, { namespace: 'tmdb', value: 43 }]),
    ]);
    expect(graph.lookup('movie', [imdb], ['tmdb'])).toEqual({ status: 'ambiguous' });
  });

  it('refuses contradictory observed identifiers', () => {
    const tmdb = { namespace: 'tmdb', value: 42 } as const;
    const graph = implementation().createMediaIdGraph([
      evidence([tmdb, { namespace: 'imdb', value: 'tt0000042' }]),
    ]);
    expect(
      graph.lookup('movie', [tmdb, { namespace: 'imdb', value: 'tt0000043' }], ['tmdb']),
    ).toEqual({ status: 'ambiguous' });
  });

  it('does not invent a missing cross-provider link', () => {
    const tmdb = { namespace: 'tmdb', value: 42 } as const;
    const graph = implementation().createMediaIdGraph([evidence([tmdb])]);
    expect(graph.lookup('movie', [tmdb], ['imdb'])).toEqual({ status: 'missing' });
  });

  it('keeps movie and show namespaces separate', () => {
    const tmdb = { namespace: 'tmdb', value: 42 } as const;
    const graph = implementation().createMediaIdGraph([
      evidence([tmdb, { namespace: 'imdb', value: 'tt0000042' }]),
    ]);
    expect(graph.lookup('show', [tmdb], ['imdb'])).toEqual({ status: 'missing' });
  });

  it('does not identify a different NeoDB instance by its local ID', () => {
    const local = {
      namespace: 'neodb',
      value: 'AbCdEf1234567890123456',
      scope: 'https://one.invalid',
    } as const;
    const graph = implementation().createMediaIdGraph([
      evidence([local, { namespace: 'tmdb', value: 42 }]),
    ]);
    expect(graph.lookup('movie', [{ ...local, scope: 'https://two.invalid' }], ['tmdb'])).toEqual({
      status: 'missing',
    });
  });

  it('rejects noncanonical numeric strings instead of coercing them', () => {
    const graph = implementation().createMediaIdGraph([]);
    for (const value of ['1e3', '4.2', '-42', '0042', '9007199254740992']) {
      expect(graph.lookup('movie', [{ namespace: 'tmdb', value }], ['tmdb'])).toEqual({
        status: 'missing',
      });
    }
  });

  it('does not retain mutable evidence references or expose mutable graph state', () => {
    const input: MediaIdentifier[] = [{ namespace: 'tmdb', value: 42 }];
    const graph = implementation().createMediaIdGraph([evidence(input)]);
    input.splice(0, 1, { namespace: 'tmdb', value: 99 });
    const original = [{ namespace: 'tmdb', value: 42 }] as const;
    const result = graph.lookup('movie', original, ['tmdb']);
    expect(result).toMatchObject({
      status: 'resolved',
      identifiers: [{ namespace: 'tmdb', value: '42' }],
    });
    if (result.status !== 'resolved') throw new Error('Identity not resolved');
    expect(Object.isFrozen(result.identifiers)).toBe(true);
    expect(Object.isFrozen(result.identifiers[0])).toBe(true);
    expect(graph.lookup('movie', original, ['imdb'])).toEqual({ status: 'missing' });
  });
});

describe('CS-100 cursor preview and account-scoped eligibility', () => {
  it('partitions six mutually exclusive buckets without writes or network requests', async () => {
    await configure('trakt');
    const events = [
      occurrence('eligible'),
      occurrence('delivered'),
      occurrence('unsupported', 'novel'),
      occurrence('missing', 'movie', {}),
      occurrence('ambiguous', 'movie', { tmdb: 43 }),
      { ...occurrence('cancelled'), status: 'failed' as const, lastError: 'Cancelled by user' },
    ];
    await seed(events, [receipt('delivered', 'trakt', ACCOUNT)]);
    const runner = engine();
    await runner.installGraph([
      evidence([
        { namespace: 'tmdb', value: 43 },
        { namespace: 'imdb', value: 'tt0000043' },
      ]),
      evidence([
        { namespace: 'tmdb', value: 43 },
        { namespace: 'imdb', value: 'tt0000044' },
      ]),
    ]);
    const before = await snapshot();
    const preview = await runner.preview(request('trakt'));
    expect(preview.total).toBe(6);
    expect(preview.counts).toEqual({
      eligible: 1,
      alreadyDelivered: 1,
      skippedUnsupportedMedia: 1,
      skippedMissingId: 1,
      skippedAmbiguousId: 1,
      skippedDisabledOrUnauthorized: 1,
    });
    expect(await snapshot()).toEqual(before);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('streams beyond the 25,000-record snapshot cap with equal timestamps', async () => {
    await configure();
    await seed(
      Array.from({ length: 25_001 }, (_, index) =>
        occurrence(`row-${String(index).padStart(5, '0')}`),
      ),
    );
    const snapshotSpy = vi.spyOn(ledger, 'historySnapshot');
    const cursorSpy = vi.spyOn(IDBIndex.prototype, 'openCursor');
    const preview = await engine().preview({ ...request(), pageSize: 257 });
    expect(preview.total).toBe(25_001);
    expect(preview.counts.eligible).toBe(25_001);
    expect(cursorSpy).toHaveBeenCalled();
    expect(snapshotSpy).not.toHaveBeenCalled();
    expect(await ledger.historyCount()).toBe(25_001);
    expect(fetch).not.toHaveBeenCalled();
  }, 60_000);

  it('counts a confirmed success only for the selected account and destination', async () => {
    await configure();
    await seed(
      ['same', 'old-account', 'different-provider'].map((id) => occurrence(id)),
      [
        receipt('same', 'webhook', ACCOUNT),
        receipt('old-account', 'webhook', OTHER_ACCOUNT),
        receipt('different-provider', 'trakt', ACCOUNT),
      ],
    );
    const preview = await engine().preview(request());
    expect(preview.counts).toMatchObject({ eligible: 2, alreadyDelivered: 1 });
    expect(preview.total).toBe(3);
  });

  it('never treats uncertain or unbound legacy outcomes as safe replay intent', async () => {
    await configure();
    await seed(
      ['unknown', 'legacy'].map((id) => occurrence(id)),
      [
        receipt('unknown', 'webhook', ACCOUNT, 'uncertain'),
        receipt('legacy', 'webhook', undefined),
      ],
    );
    expect((await engine().preview(request())).counts).toMatchObject({
      eligible: 0,
      alreadyDelivered: 0,
      skippedDisabledOrUnauthorized: 2,
    });
  });

  it('permits an ID-free webhook but not an unresolved Ryot title', async () => {
    await configure();
    await configure('ryot');
    await seed([{ ...occurrence('unknown'), resolved: undefined }]);
    const runner = engine();
    expect((await runner.preview(request())).counts.eligible).toBe(1);
    expect((await runner.preview(request('ryot'))).counts.skippedMissingId).toBe(1);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('excludes disabled Kitsu even if legacy credentials are present', async () => {
    await configure('kitsu');
    await seed([occurrence('anime', 'anime', { kitsu: 42 })]);
    const preview = await engine().preview(request('kitsu'));
    expect(preview.counts.skippedDisabledOrUnauthorized).toBe(1);
    expect(preview.counts.eligible).toBe(0);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('rejects a preview after the source revision changes', async () => {
    await configure();
    await seed([occurrence('first')]);
    const runner = engine();
    const input = request();
    const preview = await runner.preview(input);
    await ledger.importHistory([occurrence('later')]);
    await expect(runner.start(input, preview)).rejects.toThrow();
    expect(await rows('queue')).toEqual([]);
  });

  it('keeps the selected cutoff stable', async () => {
    await configure();
    await seed([occurrence('before'), { ...occurrence('after'), createdAt: NOW + 1 }]);
    expect((await engine().preview(request())).total).toBe(1);
  });
});

describe('CS-100 durable bounded execution', () => {
  it('stamps the original occurrence and active account without duplicating history', async () => {
    await configure();
    await seed([occurrence('one')]);
    const { runner, run } = await start();
    await runner.step(run.id);
    expect(await rows('queue')).toEqual([
      expect.objectContaining({ eventId: 'one', backendId: 'webhook', accountId: ACCOUNT }),
    ]);
    expect(await ledger.historyCount()).toBe(1);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('never backfills a reread, alternate chapter, or release under review', async () => {
    await configure();
    await seed([
      { ...occurrence('local'), releaseReview: 'kept-local' },
      { ...occurrence('undecided'), status: 'needs-confirmation', releaseReview: 'unreviewed' },
      { ...occurrence('reread'), localReread: true },
      { ...occurrence('canonical-alt'), alternateRelease: true },
      { ...occurrence('explicit-review'), releaseReview: 'review-match' },
      occurrence('ordinary'),
    ]);
    const { counts } = await engine().preview(request());
    expect(counts.eligible).toBe(1);
    expect(counts.skippedDisabledOrUnauthorized).toBe(5);
  });

  it('preserves another account receipt when explicitly backfilling to the new account', async () => {
    await configure();
    const old = receipt('one', 'webhook', OTHER_ACCOUNT);
    await seed([{ ...occurrence('one'), status: 'sent', delivered: { webhook: 'ok' } }], [old]);
    const { runner, run } = await start();
    await runner.step(run.id);
    expect(await rows('receipts')).toEqual([old]);
    expect(await rows('queue')).toEqual([
      expect.objectContaining({ eventId: 'one', accountId: ACCOUNT }),
    ]);
    expect(await ledger.historyCount()).toBe(1);
  });

  it('limits each step to maxBatchSize and preserves pacing across a reopened database', async () => {
    await configure();
    await seed(['a', 'b', 'c'].map((id) => occurrence(id)));
    const { runner, run } = await start();
    const first = await runner.step(run.id);
    expect(first.enqueued).toBe(destination('webhook').capabilities.maxBatchSize);
    expect(first.cursor).toBeDefined();
    database.close();
    database = new LedgerDatabase(indexedDB);
    ledger = new Ledger(database);
    const reopened = engine();
    expect(await reopened.checkpoint(run.id)).toEqual(first);
    await reopened.step(run.id);
    expect(await rows('queue')).toHaveLength(1);
    clock += 1000;
    await reopened.step(run.id);
    clock += 1000;
    await reopened.step(run.id);
    expect(await rows('queue')).toHaveLength(3);
    expect(await reopened.checkpoint(run.id)).toMatchObject({ enqueued: 3 });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('does not duplicate intents when steps race', async () => {
    await configure();
    await seed([occurrence('one')]);
    const { runner, run } = await start();
    await Promise.all([runner.step(run.id), engine().step(run.id)]);
    expect(await rows('queue')).toHaveLength(1);
    expect(await runner.checkpoint(run.id)).toMatchObject({ enqueued: 1 });
  });

  it('rolls back queue insertion and cursor together if the IDB transaction aborts', async () => {
    await configure();
    await seed([occurrence('one')]);
    const { runner, run } = await start();
    const add = IDBObjectStore.prototype.add;
    const spy = vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (
      this: IDBObjectStore,
      value: unknown,
      key?: IDBValidKey,
    ) {
      const result = add.call(this, value, key);
      if (this.name === 'queue')
        result.addEventListener('success', () => this.transaction.abort(), { once: true });
      return result;
    });
    await expect(runner.step(run.id)).rejects.toThrow();
    spy.mockRestore();
    expect(await rows('queue')).toEqual([]);
    expect(await runner.checkpoint(run.id)).toEqual(run);
    await runner.step(run.id);
    expect(await rows('queue')).toHaveLength(1);
  });
});

describe('CS-100 shared SDK and fail-closed settlement', () => {
  it('refuses revoked capability-selected consent before enqueue', async () => {
    await configure();
    await seed([occurrence('one')]);
    const { runner, run } = await start();
    consent.mockImplementation(async (feature) => feature !== 'webhook');
    expect((await runner.step(run.id)).status).toBe('blocked');
    expect(consent).toHaveBeenCalledWith('webhook');
    expect(await rows('queue')).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('refuses a custom endpoint changed without renewed approval', async () => {
    await configure();
    await seed([occurrence('one')]);
    const { runner, run } = await start();
    store.set('backends:webhook', {
      accountId: ACCOUNT,
      url: 'https://unapproved.invalid/scrobble',
      approvedEndpointFingerprint: await fingerprint(ENDPOINT),
    });
    expect((await runner.step(run.id)).status).toBe('blocked');
    expect(await rows('queue')).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('routes a backfill job through the registered SDK, with sanitized wire data', async () => {
    await configure();
    await seed([occurrence('one')]);
    const { runner, run } = await start();
    await runner.step(run.id);
    const adapter = destination('webhook');
    const legacy = vi.spyOn(adapter, 'scrobble');
    vi.mocked(fetch).mockImplementation(async () => new Response('{}'));
    await drain([adapter], clock);
    expect(legacy).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(1);
    const payload = String(vi.mocked(fetch).mock.calls[0]?.[1]?.body);
    expect(payload).toContain('Fixture title');
    expect(payload).not.toContain('PRIVATE_QUERY');
    expect(payload).not.toContain('PRIVATE_FRAGMENT');
    expect(await rows('receipts')).toEqual([
      expect.objectContaining({ eventId: 'one', accountId: ACCOUNT, outcome: 'ok' }),
    ]);
  });

  it('preserves history and credentials on a real Hardcover capacity refusal', async () => {
    await configure('hardcover');
    await seed([occurrence('book', 'novel', { hardcover: 42 })]);
    const { runner, run } = await start('hardcover');
    await runner.step(run.id);
    const credentials = structuredClone(store.get('backends:hardcover'));
    vi.mocked(fetch).mockImplementation(async (_url, init) => {
      const { query } = JSON.parse(String(init?.body)) as { query: string };
      if (query.startsWith('query Me')) {
        return Response.json({ data: { me: [{ id: 7 }] } });
      }
      if (query.startsWith('query Library')) {
        return Response.json({ data: { user_books: [] } });
      }
      return Response.json({ errors: [{ message: 'request_exceeds_capacity' }] }, { status: 403 });
    });
    await drain([destination('hardcover')], clock);
    expect(await rows('queue')).toEqual([]);
    expect(await rows('receipts')).toEqual([
      expect.objectContaining({ eventId: 'book', accountId: ACCOUNT, outcome: 'failed' }),
    ]);
    expect(store.get('backends:hardcover')).toEqual(credentials);
    expect(await ledger.historyCount()).toBe(1);
  });

  it('never replays a possibly dispatched non-idempotent job after worker restart', async () => {
    await configure();
    await seed([occurrence('one')]);
    const { runner, run } = await start();
    await runner.step(run.id);
    const adapter = destination('webhook');
    expect(adapter.capabilities.supportsIdempotencyKey).toBe(false);
    expect(await ledger.claim('one', adapter.id, 'abandoned-claim', clock, false, ACCOUNT)).toBe(
      true,
    );
    await drain([adapter], clock + 1000);
    await drain([adapter], clock + 2000);
    expect(fetch).not.toHaveBeenCalled();
    expect(await rows('queue')).toEqual([]);
    expect(await rows('receipts')).toEqual([
      expect.objectContaining({ eventId: 'one', accountId: ACCOUNT, outcome: 'uncertain' }),
    ]);
    expect((await engine().preview(request())).counts.eligible).toBe(0);
  });

  it('blocks delivery to a replacement account even for previously queued backfill jobs', async () => {
    await configure();
    await seed([occurrence('one')]);
    const { runner, run } = await start();
    await runner.step(run.id);
    await configure('webhook', OTHER_ACCOUNT);
    await drain([destination('webhook')], clock);
    expect(fetch).not.toHaveBeenCalled();
    expect(await rows('queue')).toEqual([
      expect.objectContaining({ eventId: 'one', accountId: ACCOUNT, attempts: 0 }),
    ]);
  });
});

describe('CS-100 durable controls', () => {
  it('does not enqueue while paused, then resumes from the original cursor', async () => {
    await configure();
    await seed(['a', 'b'].map((id) => occurrence(id)));
    const { runner, run } = await start();
    await runner.step(run.id);
    await runner.pause(run.id);
    clock += 1000;
    expect((await engine().step(run.id)).status).toBe('paused');
    expect(await rows('queue')).toHaveLength(1);
    await engine().resume(run.id);
    await engine().step(run.id);
    expect(await rows('queue')).toHaveLength(2);
  });

  it('persists cancellation and leaves earlier history and receipts untouched', async () => {
    await configure();
    await seed(
      ['a', 'b'].map((id) => occurrence(id)),
      [receipt('a', 'trakt', ACCOUNT)],
    );
    const { runner, run } = await start();
    await runner.step(run.id);
    const receipts = await rows('receipts');
    await runner.cancel(run.id);
    clock += 1000;
    expect((await engine().step(run.id)).status).toBe('cancelled');
    expect(await rows('queue')).toHaveLength(1);
    expect(await rows('receipts')).toEqual(receipts);
    expect(await ledger.historyCount()).toBe(2);
  });

  it('does not advance an uncommitted step when its signal is already aborted', async () => {
    await configure();
    await seed([occurrence('one')]);
    const { runner, run } = await start();
    const controller = new AbortController();
    controller.abort();
    await expect(runner.step(run.id, controller.signal)).rejects.toThrow();
    expect(await runner.checkpoint(run.id)).toEqual(run);
    expect(await rows('queue')).toEqual([]);
  });

  it('durably blocks further enqueueing when the account switches mid-run', async () => {
    await configure();
    await seed(['a', 'b'].map((id) => occurrence(id)));
    const { runner, run } = await start();
    await runner.step(run.id);
    await configure('webhook', OTHER_ACCOUNT);
    clock += 1000;
    expect((await runner.step(run.id)).status).toBe('blocked');
    expect(await engine().checkpoint(run.id)).toMatchObject({ status: 'blocked', enqueued: 1 });
    expect(await rows('queue')).toEqual([expect.objectContaining({ accountId: ACCOUNT })]);
    expect(fetch).not.toHaveBeenCalled();
  });
});
