import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScrobbleEvent } from '../../types';
import { LedgerDatabase, readRequest, type LedgerStore } from '../ledger/database';
import { Ledger, type LedgerReceipt } from '../ledger/ledger';
import { archivedReceiptRecord } from '../ledger/backfill-records';
import type {
  DecisionEvidence,
  DiagnosticReason,
  TriageImplementation,
  TriageTarget,
} from './triage-contract';

const { store, consent, permission } = vi.hoisted(() => ({
  store: new Map<string, unknown>(),
  consent: vi.fn(async (_feature: string) => true),
  permission: vi.fn(async () => true),
}));

vi.mock('wxt/browser', async () => ({
  browser: {
    storage: (await import('../../test/fake-storage')).fakeStorage(store),
    permissions: { contains: permission },
  },
}));

vi.mock('../data-consent', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../data-consent')>()),
  hasDataConsent: consent,
}));

import { registry } from '../../backends';
import { applicationLedger } from '../ledger/runtime';
import { drain, retryEvent } from '../queue';
import {
  RYOT_USER_QUERY,
  RYOT_SEARCH_QUERY,
  RYOT_DETAILS_QUERY,
  RYOT_HISTORY_QUERY,
  RYOT_PROGRESS_MUTATION,
} from '../../backends/ryot';

const implementations = import.meta.glob<TriageImplementation>('./engine.ts', { eager: true });

function implementation(): TriageImplementation {
  const module = implementations['./engine.ts'];
  if (!module) throw new Error('CS-102 red-first: missing triage engine.ts');
  return module;
}

const NOW = 1_800_000_000_000;
const ACCOUNT = 'fixture-account-a';
const OTHER = 'fixture-account-b';
const ENDPOINT = 'https://fixture.invalid/PRIVATE_WEBHOOK';
const RYOT = 'https://ryot.invalid/backend/graphql';
let clock: number;
let database: LedgerDatabase;
let ledger: Ledger;

function engine() {
  return implementation().createTriageEngine({
    ledger,
    database,
    destinations: registry,
    now: () => clock,
  });
}

function destination(id: string) {
  const adapter = registry.find((entry) => entry.id === id);
  if (!adapter) throw new Error('Missing registered adapter: ' + id);
  return adapter;
}

async function fingerprint(url: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(new URL(url).href));
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function configure(id = 'webhook', accountId = ACCOUNT) {
  const adapter = destination(id);
  const url = adapter.fixedEndpoint ?? (id === 'ryot' ? RYOT : ENDPOINT);
  store.set('backends:' + id, {
    url,
    accountId,
    token: 'PRIVATE_TOKEN',
    accessToken: 'PRIVATE_TOKEN',
    expiresAt: NOW + 86400000,
    userId: 'fixture-user',
    approvedEndpointFingerprint: await fingerprint(url),
    ...(id === 'webhook' ? { headers: { 'X-Fixture': 'PRIVATE_HEADER' } } : {}),
  });
}

function occurrence(id = 'one', backendId = 'webhook'): ScrobbleEvent {
  return {
    id,
    createdAt: NOW,
    state: {
      connectorId: 'fixture',
      kind: 'movie',
      url: 'https://media.invalid/watch?token=PRIVATE_QUERY#PRIVATE_FRAGMENT',
      rawTitle: 'Fixture title',
      progress: 1,
      paused: false,
      capturedAt: NOW,
    },
    resolved: {
      kind: 'movie',
      title: 'Fixture title',
      ids: { tmdb: 42 },
      confidence: 1,
      source: 'user',
    },
    status: 'failed',
    attempts: 1,
    destinationIds: [backendId],
    delivered: { [backendId]: 'uncertain' },
    lastError: 'PRIVATE_ERROR',
  };
}

function receipt(
  eventId = 'one',
  backendId = 'webhook',
  accountId: string | undefined = ACCOUNT,
  outcome: LedgerReceipt['outcome'] = 'uncertain',
): LedgerReceipt {
  return {
    eventId,
    backendId,
    accountId,
    outcome,
    outcomeAt: NOW,
    attempts: 1,
    claimToken: 'PRIVATE_CLAIM',
    lastError: 'PRIVATE_ERROR https://fixture.invalid/PRIVATE_WEBHOOK',
  };
}

async function seed(
  events: readonly ScrobbleEvent[],
  receipts: readonly LedgerReceipt[],
  archives: readonly LedgerReceipt[] = [],
) {
  await database.transact(['events', 'receipts', 'meta'], 'readwrite', (tx, finish) => {
    for (const event of events) tx.objectStore('events').add(event);
    for (const row of receipts) tx.objectStore('receipts').add(row);
    for (const row of archives) tx.objectStore('meta').add(archivedReceiptRecord(row));
    finish(undefined);
  });
}

function rows<T>(name: LedgerStore): Promise<T[]> {
  return database.transact([name], 'readonly', (tx, finish) => {
    readRequest(tx, tx.objectStore(name).getAll(), (values) => finish(values as T[]));
  });
}

async function source() {
  return Promise.all((['events', 'receipts', 'queue'] as const).map((name) => rows(name)));
}

async function target(eventId = 'one', destinationId = 'webhook'): Promise<TriageTarget> {
  const row = (await engine().list()).rows.find(
    (entry) => entry.target.eventId === eventId && entry.target.destinationId === destinationId,
  );
  if (!row) throw new Error('Expected uncertain receipt not listed');
  return row.target;
}

async function fixture(id = 'webhook') {
  await configure(id);
  await seed([occurrence('one', id)], [receipt('one', id)]);
  return target('one', id);
}

function retry(target: TriageTarget) {
  return engine().apply({ target, action: 'retry_once', acknowledgeDuplicateRisk: true });
}

const capture = {
  stage: 'capture',
  matched: true,
  hostPermission: true,
  consent: true,
  paused: false,
  shortPlayback: false,
  thresholdMet: true,
} as const;

const delivery = {
  stage: 'destination',
  availability: 'active',
  consent: true,
  accountMatches: true,
  identity: 'resolved',
  outcome: 'delivered',
} as const;

async function observe(evidence: DecisionEvidence, tabId = 7, documentId = 'doc-a') {
  await engine().recordDecision({
    tabId,
    documentId,
    observedAt: clock,
    siteUrl: 'https://media.invalid/PRIVATE_PATH?token=PRIVATE_QUERY#PRIVATE_FRAGMENT',
    evidence,
  });
}

beforeEach(async () => {
  store.clear();
  consent.mockReset();
  consent.mockResolvedValue(true);
  permission.mockReset();
  permission.mockResolvedValue(true);
  clock = NOW;
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      throw new Error('Unexpected network request in CS-102 fixture');
    }),
  );
  ledger = await applicationLedger();
  database = new LedgerDatabase(indexedDB);
  // Do not let a missing engine satisfy a rejection-only assertion.
  implementation();
});

afterEach(() => {
  database.close();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('CS-102 diagnostic reasons', () => {
  const cases: readonly [DiagnosticReason, DecisionEvidence][] = [
    ['unmatched-site', { ...capture, matched: false, hostPermission: false }],
    ['missing-host-permission', { ...capture, hostPermission: false, consent: false }],
    ['missing-consent', { ...capture, consent: false }],
    ['paused', { ...capture, paused: true, thresholdMet: false }],
    ['short-playback', { ...capture, shortPlayback: true, thresholdMet: false }],
    ['threshold-not-met', { ...capture, thresholdMet: false }],
    ['eligible', capture],
    ['disabled-destination', { ...delivery, availability: 'disabled' }],
    ['missing-consent', { ...delivery, consent: false }],
    ['account-mismatch', { ...delivery, accountMatches: false }],
    ['missing-id', { ...delivery, identity: 'missing' }],
    ['ambiguous-id', { ...delivery, identity: 'ambiguous' }],
    ['rate-limited', { ...delivery, outcome: 'rate-limited' }],
    ['capacity-rejected', { ...delivery, outcome: 'capacity-rejected' }],
    ['transport-error', { ...delivery, outcome: 'transport-error' }],
    ['uncertain', { ...delivery, outcome: 'uncertain' }],
    ['delivered', delivery],
  ];

  it.each(cases)('derives %s from structured decision evidence', async (reason, evidence) => {
    await engine().beginDocument(7, 'doc-a');
    await observe(evidence);
    expect(await engine().inspectTab(7)).toEqual([
      { reason, observedAt: NOW, origin: 'https://media.invalid' },
    ]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('keeps diagnostic reads local, readonly and strictly allowlisted', async () => {
    await engine().beginDocument(7, 'doc-a');
    await seed([occurrence()], [receipt()]);
    const before = await source();
    const config = {
      tabId: 7,
      documentId: 'doc-a',
      observedAt: NOW,
      evidence: { ...delivery, outcome: 'uncertain' } as const,
      siteUrl: 'https://media.invalid/PRIVATE_PATH?token=PRIVATE_QUERY#PRIVATE_FRAGMENT',
      eventId: 'one',
      destinationId: 'webhook',
      headers: { Authorization: 'PRIVATE_TOKEN' },
      endpoint: ENDPOINT,
      error: 'PRIVATE_ERROR',
    };
    await engine().recordDecision(config);
    const snapshot = await rows('meta');
    const data = await engine().inspectTab(7);
    expect(data).toEqual([
      {
        reason: 'uncertain',
        observedAt: NOW,
        origin: 'https://media.invalid',
        eventId: 'one',
        destinationId: 'webhook',
      },
    ]);
    expect(JSON.stringify(data)).not.toContain('PRIVATE_');
    expect(JSON.stringify(snapshot)).not.toContain('PRIVATE_');
    expect(await source()).toEqual(before);
    expect(await rows('meta')).toEqual(snapshot);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('omits credential-bearing and non-web origins', async () => {
    await engine().beginDocument(7, 'doc-a');
    for (const siteUrl of ['https://secret:secret@media.invalid/path', 'file:///private']) {
      await engine().recordDecision({
        tabId: 7,
        documentId: 'doc-a',
        observedAt: clock++,
        evidence: capture,
        siteUrl,
      });
    }
    const data = await engine().inspectTab(7);
    expect(data).toHaveLength(2);
    expect(data.every((row) => row.origin === undefined)).toBe(true);
  });
});

describe('CS-102 bounded document lifecycle', () => {
  it('isolates tabs and rejects stale document decisions after navigation', async () => {
    await engine().beginDocument(7, 'doc-a');
    await engine().beginDocument(8, 'doc-b');
    await observe(capture);
    await observe({ ...capture, paused: true }, 8, 'doc-b');
    await engine().beginDocument(7, 'doc-new');
    await observe(delivery);
    expect(await engine().inspectTab(7)).toEqual([]);
    expect(await engine().inspectTab(8)).toMatchObject([{ reason: 'paused' }]);
    await observe(capture, 7, 'doc-new');
    expect(await engine().inspectTab(7)).toMatchObject([{ reason: 'eligible' }]);
  });

  it('never recreates a removed tab through a late decision', async () => {
    await engine().beginDocument(7, 'doc-a');
    await observe(capture);
    await engine().forgetTab(7);
    await observe(delivery);
    expect(await engine().inspectTab(7)).toEqual([]);
  });

  it('retains only the newest 32 decisions per tab across reopen', async () => {
    await engine().beginDocument(7, 'doc-a');
    for (let i = 0; i < 40; i++) {
      clock++;
      await observe(capture);
    }
    database.close();
    database = new LedgerDatabase(indexedDB);
    const records = await engine().inspectTab(7);
    expect(records).toHaveLength(32);
    expect(records[0]?.observedAt).toBe(NOW + 40);
    expect(records.at(-1)?.observedAt).toBe(NOW + 9);
  });

  it('bounds decisions globally and expires them without network I/O', async () => {
    for (let tab = 0; tab < 10; tab++) {
      await engine().beginDocument(tab, 'doc');
      for (let i = 0; i < 32; i++) {
        clock++;
        await observe(capture, tab, 'doc');
      }
    }
    const lengths = await Promise.all(
      Array.from({ length: 10 }, async (_, tab) => (await engine().inspectTab(tab)).length),
    );
    expect(lengths.reduce((sum, count) => sum + count, 0)).toBe(256);
    clock += 30 * 60 * 1000 + 1;
    expect(await engine().inspectTab(9)).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('CS-102 receipt selection and local triage', () => {
  it('paginates uncertain receipts without exposing account or claim data', async () => {
    await configure();
    await seed(
      ['a', 'b', 'c', 'd'].map((id) => occurrence(id)),
      [receipt('a'), receipt('b'), receipt('c'), receipt('d', 'webhook', ACCOUNT, 'ok')],
    );
    const first = await engine().list(2);
    expect(first.rows).toHaveLength(2);
    expect(first.next).toBeDefined();
    const second = await engine().list(2, first.next);
    expect(second.rows).toHaveLength(1);
    const all = [...first.rows, ...second.rows];
    expect(new Set(all.map((row) => row.target.eventId))).toEqual(new Set(['a', 'b', 'c']));
    expect(JSON.stringify(all)).not.toMatch(/PRIVATE_|fixture-account/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('confirms only the selected receipt with durable audit and zero network', async () => {
    await configure();
    const sibling = receipt('one', 'trakt', ACCOUNT, 'ok');
    await seed([occurrence()], [receipt(), sibling]);
    const selected = await target();
    expect(await engine().apply({ target: selected, action: 'confirm' })).toEqual({
      status: 'confirmed',
    });
    database.close();
    database = new LedgerDatabase(indexedDB);
    expect(await rows('receipts')).toEqual(
      expect.arrayContaining([
        sibling,
        expect.objectContaining({ outcome: 'ok', backendId: 'webhook' }),
      ]),
    );
    expect(await engine().audit(selected)).toMatchObject({
      action: 'confirm',
      provenance: 'explicit-user',
      at: NOW,
    });
    expect((await engine().list()).rows).toEqual([]);
    expect(await rows('queue')).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('dismisses from triage while retaining original uncertainty and occurrence', async () => {
    const selected = await fixture();
    const original = await source();
    expect(await engine().apply({ target: selected, action: 'dismiss' })).toEqual({
      status: 'dismissed',
    });
    expect(await source()).toEqual(original);
    expect((await engine().list()).rows).toEqual([]);
    expect(await engine().audit(selected)).toMatchObject({
      action: 'dismiss',
      provenance: 'explicit-user',
    });
    await drain([destination('webhook')], clock);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('rejects a stale target after the receipt has settled', async () => {
    const selected = await fixture();
    await database.transact(['receipts'], 'readwrite', (tx, finish) => {
      tx.objectStore('receipts').put(receipt('one', 'webhook', ACCOUNT, 'ok'));
      finish(undefined);
    });
    expect(await engine().apply({ target: selected, action: 'dismiss' })).toMatchObject({
      status: 'stale',
    });
    expect(await engine().audit(selected)).toBeUndefined();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('rejects duplicate local actions on the same receipt generation', async () => {
    const selected = await fixture();
    const results = await Promise.all([
      engine().apply({ target: selected, action: 'confirm' }),
      engine().apply({ target: selected, action: 'dismiss' }),
    ]);
    expect(
      results.filter((result) => result.status === 'confirmed' || result.status === 'dismissed'),
    ).toHaveLength(1);
    expect(results.filter((result) => result.status === 'stale')).toHaveLength(1);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('keeps archived account generations distinct and blocks cross-account actions', async () => {
    await configure();
    const current = receipt('one', 'webhook', ACCOUNT, 'ok');
    await seed([occurrence()], [current], [receipt('one', 'webhook', OTHER)]);
    const selected = await target();
    const before = await source();
    expect(await retry(selected)).toEqual({ status: 'blocked' });
    expect(await engine().apply({ target: selected, action: 'confirm' })).toEqual({
      status: 'blocked',
    });
    expect(await source()).toEqual(before);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('allows local dismissal of unbound history but never replay', async () => {
    await configure();
    await seed([occurrence()], [{ ...receipt(), accountId: undefined }]);
    const selected = await target();
    expect(await retry(selected)).toEqual({ status: 'blocked' });
    expect(await engine().apply({ target: selected, action: 'dismiss' })).toEqual({
      status: 'dismissed',
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('cleans associated triage state on occurrence deletion', async () => {
    const selected = await fixture();
    await engine().apply({ target: selected, action: 'dismiss' });
    await ledger.delete('one');
    expect(await engine().audit(selected)).toBeUndefined();
    expect((await engine().list()).rows).toEqual([]);
    expect(await retry(selected)).toEqual({ status: 'stale' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('rejects forged receipt versions without changing evidence', async () => {
    const selected = await fixture();
    const before = await source();
    expect(
      await engine().apply({ target: { ...selected, version: 'forged' }, action: 'confirm' }),
    ).toEqual({ status: 'stale' });
    expect(await source()).toEqual(before);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('isolates Unicode occurrence IDs and cleans audit on clear', async () => {
    await configure();
    const id = '猫-😀';
    const other = id + ':other';
    await seed([occurrence(id), occurrence(other)], [receipt(id), receipt(other)]);
    const selected = await target(id);
    const sibling = await target(other);
    await engine().apply({ target: selected, action: 'dismiss' });
    expect(await engine().audit(sibling)).toBeUndefined();
    expect((await engine().list()).rows.map((row) => row.target.eventId)).toEqual([other]);
    await ledger.clear();
    expect(await engine().audit(selected)).toBeUndefined();
    expect((await engine().list()).rows).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('cannot bypass per-receipt triage through occurrence-wide native retry', async () => {
    await fixture();
    const before = await source();
    expect(await retryEvent('one', { acknowledgeUncertain: true })).toBe(false);
    expect(await source()).toEqual(before);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('CS-102 manual retry SDK gates and durability', () => {
  it('does not reserve, consume, or send an uncertain receipt for a newly local-only source', async () => {
    const selected = await fixture();
    const before = await source();
    store.set('site-policy:v1', [{ origin: 'https://media.invalid', destinations: [] }]);
    expect(await retry(selected)).toEqual({ status: 'blocked' });
    expect(await source()).toEqual(before);
    expect(await engine().audit(selected)).toBeUndefined();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('requires affirmative duplicate-risk acknowledgement', async () => {
    const selected = await fixture();
    expect(await engine().apply({ target: selected, action: 'retry_once' })).toEqual({
      status: 'invalid',
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('uses the registered SDK once and preserves sibling receipts', async () => {
    await configure();
    const sibling = receipt('one', 'trakt', ACCOUNT, 'ok');
    await seed([occurrence()], [receipt(), sibling]);
    const selected = await target();
    const legacy = vi.spyOn(destination('webhook'), 'scrobble');
    vi.mocked(fetch).mockImplementation(async () => new Response('{}'));
    expect(await retry(selected)).toEqual({ status: 'retried', outcome: 'ok' });
    expect(legacy).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(String(vi.mocked(fetch).mock.calls[0]?.[1]?.body)).not.toContain('PRIVATE_QUERY');
    expect(await rows('receipts')).toEqual(
      expect.arrayContaining([
        sibling,
        expect.objectContaining({ backendId: 'webhook', outcome: 'ok' }),
      ]),
    );
    expect(await engine().audit(selected)).toMatchObject({
      action: 'retry_once',
      provenance: 'explicit-user',
      outcome: 'ok',
    });
    expect(await rows('queue')).toEqual([]);
  });

  it('allows at most one SDK mutation when two retry actions race', async () => {
    const selected = await fixture();
    vi.mocked(fetch).mockImplementation(async () => new Response('{}'));
    const results = await Promise.all([retry(selected), retry(selected)]);
    expect(results.filter((result) => result.status === 'retried')).toHaveLength(1);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(await rows('queue')).toEqual([]);
  });

  it('never requeues a lost response for a non-idempotent destination after reopen', async () => {
    const selected = await fixture();
    expect(destination('webhook').capabilities.supportsIdempotencyKey).toBe(false);
    vi.mocked(fetch).mockRejectedValue(new Error('Response lost'));
    expect(await retry(selected)).toEqual({ status: 'retried', outcome: 'uncertain' });
    expect(fetch).toHaveBeenCalledTimes(1);
    database.close();
    database = new LedgerDatabase(indexedDB);
    await drain([destination('webhook')], clock + 100000);
    const renewed = await target();
    expect(await retry(renewed)).toEqual({ status: 'blocked' });
    expect(await rows('queue')).toEqual([]);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(await rows('receipts')).toEqual([expect.objectContaining({ outcome: 'uncertain' })]);
  });

  it('blocks retry after consent is revoked', async () => {
    const selected = await fixture();
    consent.mockImplementation(async (feature) => feature !== 'webhook');
    expect(await retry(selected)).toEqual({ status: 'blocked' });
    expect(consent).toHaveBeenCalledWith('webhook');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('blocks retry after the endpoint changes without approval', async () => {
    const selected = await fixture();
    store.set('backends:webhook', {
      accountId: ACCOUNT,
      url: 'https://unapproved.invalid/secret',
      approvedEndpointFingerprint: await fingerprint(ENDPOINT),
    });
    expect(await retry(selected)).toEqual({ status: 'blocked' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('blocks retry after account generation changes', async () => {
    const selected = await fixture();
    await configure('webhook', OTHER);
    expect(await retry(selected)).toEqual({ status: 'blocked' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('rejects disabled Kitsu even if credentials exist', async () => {
    const selected = await fixture('kitsu');
    expect(destination('kitsu').capabilities.availability).toBe('disabled');
    expect(await retry(selected)).toEqual({ status: 'blocked' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('blocks Ryot when host permission is revoked or authentication is absent', async () => {
    const selected = await fixture('ryot');
    permission.mockResolvedValue(false);
    expect(await retry(selected)).toEqual({ status: 'blocked' });
    permission.mockResolvedValue(true);
    store.set('backends:ryot', {
      accountId: ACCOUNT,
      url: RYOT,
      approvedEndpointFingerprint: await fingerprint(RYOT),
    });
    expect(await retry(selected)).toEqual({ status: 'blocked' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('reconciles an already committed Ryot CE occurrence without another mutation', async () => {
    const selected = await fixture('ryot');
    const metadata = {
      id: 'metadata-42',
      title: 'Fixture title',
      lot: 'MOVIE',
      source: 'TMDB',
      identifier: '42',
    };
    const requests: string[] = [];
    vi.mocked(fetch).mockImplementation(async (_url, init) => {
      const { query } = JSON.parse(String(init?.body)) as { query: string };
      requests.push(query);
      if (query === RYOT_USER_QUERY)
        return Response.json({ data: { userDetails: { id: 'fixture-user' } } });
      if (query === RYOT_SEARCH_QUERY)
        return Response.json({ data: { metadataSearch: { response: { items: [metadata.id] } } } });
      if (query === RYOT_DETAILS_QUERY)
        return Response.json({ data: { metadataDetails: { response: metadata } } });
      if (query === RYOT_HISTORY_QUERY)
        return Response.json({
          data: {
            userMetadataDetails: {
              response: {
                history: [
                  {
                    id: 'seen-1',
                    userId: 'fixture-user',
                    metadataId: 'metadata-42',
                    progress: 100,
                    finishedOn: new Date(NOW).toISOString(),
                  },
                ],
              },
            },
          },
        });
      throw new Error('Unexpected Ryot mutation');
    });
    expect(await retry(selected)).toEqual({ status: 'retried', outcome: 'ok' });
    expect(requests).toContain(RYOT_HISTORY_QUERY);
    expect(requests).not.toContain(RYOT_PROGRESS_MUTATION);
    expect(await rows('queue')).toEqual([]);
  });

  it('preserves uncertainty if an explicit retry gets an ambiguous HTTP response', async () => {
    const selected = await fixture();
    vi.mocked(fetch).mockImplementation(async () => new Response('{}', { status: 503 }));
    expect(await retry(selected)).toEqual({ status: 'retried', outcome: 'uncertain' });
    await drain([destination('webhook')], clock + 100000);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(await rows('queue')).toEqual([]);
    expect(await rows('receipts')).toEqual([expect.objectContaining({ outcome: 'uncertain' })]);
  });

  it('does not retry unresolved Ryot identity', async () => {
    await configure('ryot');
    await seed([{ ...occurrence('one', 'ryot'), resolved: undefined }], [receipt('one', 'ryot')]);
    expect(await retry(await target('one', 'ryot'))).toEqual({ status: 'blocked' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('does not send if the durable reservation transaction aborts', async () => {
    const selected = await fixture();
    const before = await source();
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
    try {
      await expect(retry(selected)).rejects.toThrow();
    } finally {
      spy.mockRestore();
    }
    expect(await source()).toEqual(before);
    expect(fetch).not.toHaveBeenCalled();
  });
});
