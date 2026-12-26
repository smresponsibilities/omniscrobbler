import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { registry } from '../backends';
import type { ScrobbleEvent } from '../types';
import { classifyCandidate } from './backfill/planner';
import { createMediaIdGraph } from './backfill/id-graph';
import { EMPTY_BLOCKLIST } from './blocklist';
import { exportStore, importStore, portableEvent } from './backup';
import { correctHistoryEntry, correctLocalMetadata, deleteHistoryEntry } from './history';
import { applicationLedger } from './ledger/runtime';
import { prepareMigration } from './ledger/ledger';
import {
  deleteManualHistory,
  MANUAL_HISTORY_UNDO_MS,
  saveManualHistory,
  undoManualHistoryDeletion,
} from './manual-history';
import { manualHistoryBasis, type ManualHistoryDraft } from './manual-history-record';
import { validMediaState } from './message-boundary';
import { enqueue, retryEvent } from './queue';
import { allowedCandidates } from './site-policy';

const store = vi.hoisted(() => new Map<string, unknown>());
vi.mock('wxt/browser', async () => ({
  browser: { storage: (await import('../test/fake-storage')).fakeStorage(store) },
}));

const id = 'manual-history-12345678-1234-4234-8234-123456789abc';
const otherId = 'manual-history-12345678-1234-4234-8234-123456789abd';
const today = new Date(2026, 11, 24, 10).getTime();
const draft: ManualHistoryDraft = {
  title: '  A reread · 第二章  ',
  kind: 'manga',
  date: '2024-02-29',
  chapter: '6.5',
};

beforeEach(() => {
  store.clear();
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
});
afterEach(() => vi.unstubAllGlobals());

async function saved(input = draft, intent = { id }) {
  const result = await saveManualHistory(input, intent, today);
  if (result.status === 'changed') throw new Error('Fixture did not save');
  return result.event;
}

describe('manual local History', () => {
  it('records a historical calendar date and a fractional chapter with no URL, match, session or queue', async () => {
    const event = await saved();
    expect(event).toMatchObject({
      id,
      status: 'pending',
      resolutionPending: false,
      delivered: {},
      manualDate: '2024-02-29',
      state: {
        connectorId: 'manual-history',
        url: '',
        rawTitle: 'A reread · 第二章',
        kind: 'manga',
        chapter: 6.5,
        progress: 1,
      },
    });
    expect(event.state.episode).toBeUndefined();
    expect(event.resolved).toBeUndefined();
    const ledger = await applicationLedger();
    expect(await ledger.historyPage(10, undefined, { status: 'manual' })).toEqual([event]);
    expect(await ledger.dueJobs(Number.MAX_SAFE_INTEGER)).toEqual([]);
    expect(await ledger.eventsByStatus('needs-confirmation')).toEqual([]);
  });

  it('uses an idempotency key for a repeated submission without collapsing a deliberate reread', async () => {
    const pair = await Promise.all([
      saveManualHistory(draft, { id }, today),
      saveManualHistory(draft, { id }, today),
    ]);
    expect(pair.map((value) => value.status).sort()).toEqual(['saved', 'unchanged']);
    await saved(draft, { id: otherId });
    expect(await (await applicationLedger()).historyCount()).toBe(2);
  });

  it.each([
    { date: '2024-02-30' },
    { date: '2026-12-25' },
    { title: '\u0000 unsafe' },
    { title: '   ' },
    { chapter: '3e1' },
    { chapter: '1.1234' },
    { kind: 'show' as const, season: '1.5' },
  ])('does not persist invalid input (%o)', async (invalid) => {
    await expect(saveManualHistory({ ...draft, ...invalid }, { id }, today)).rejects.toThrow();
    expect(await (await applicationLedger()).historyCount()).toBe(0);
  });

  it('keeps episode zero meaningful, removes fields from an edited media kind, and refuses stale or deleted edits', async () => {
    const event = await saved({ ...draft, kind: 'show', season: '0', episode: '0' });
    expect(event.state.season).toBe(0);
    expect(event.state.episode).toBe(0);
    expect(event.state.chapter).toBeUndefined();
    const edit = { id, expectedBasis: manualHistoryBasis(event) };
    const change = await saveManualHistory(draft, edit, today);
    expect(change).toMatchObject({
      status: 'saved',
      event: { id, manualDate: draft.date, state: { kind: 'manga', chapter: 6.5 } },
    });
    const ledger = await applicationLedger();
    expect((await ledger.getEvent(id))?.state.episode).toBeUndefined();
    expect(await saveManualHistory({ ...draft, title: 'Stale writer' }, edit, today)).toEqual({
      status: 'changed',
    });
    expect(await correctHistoryEntry(id, { chapter: 10 })).toBeNull();
    expect(await correctLocalMetadata(id, { kind: 'movie', title: 'Wrong route' })).toBeNull();
    await deleteHistoryEntry(id);
    expect(await saveManualHistory(draft, edit, today)).toEqual({ status: 'changed' });
    expect(await ledger.getEvent(id)).toBeUndefined();
  });

  it('round-trips an explicit backup and ignores imported URLs, provider outcomes and queue metadata', async () => {
    const event = await saved();
    const archive = await exportStore();
    expect(archive.store.history).toEqual([event]);
    const tainted: ScrobbleEvent = {
      ...event,
      status: 'sent',
      delivered: { trakt: 'ok' },
      resolutionPending: true,
      destinationIds: ['trakt'],
      state: { ...event.state, url: 'https://example.invalid/secret?token=fixture' },
    };
    expect(portableEvent(tainted)).toEqual(event);
    vi.stubGlobal('indexedDB', new IDBFactory());
    expect(await importStore({ ...archive, store: { history: [tainted] } })).toMatchObject({
      added: 1,
    });
    expect(await importStore(archive)).toMatchObject({ added: 0 });
    const ledger = await applicationLedger();
    expect(await ledger.getEvent(id)).toEqual(event);
    expect(await ledger.dueJobs(Number.MAX_SAFE_INTEGER)).toEqual([]);
    const migrated = prepareMigration({
      history: [tainted],
      queue: [{ ...tainted, status: 'queued' }],
      receipts: [{ eventId: id, backendId: 'trakt', outcome: 'ok', outcomeAt: 1, attempts: 1 }],
    });
    expect(migrated.events).toEqual([event]);
    expect(migrated.jobs).toEqual([]);
    expect(migrated.receipts).toEqual([]);
  });

  it('blocks explicit delivery and a no-ID destination sweep, even with a replaced source discriminator', async () => {
    const event = await saved();
    const forged: ScrobbleEvent = {
      ...event,
      state: { ...event.state, connectorId: 'generic-video', url: 'https://example.invalid/' },
      destinationIds: ['webhook'],
      status: 'queued',
    };
    expect(validMediaState({ ...event.state, url: 'https://example.invalid/' })).toBe(false);
    const ledger = await applicationLedger();
    expect(await enqueue(forged, 0)).toBeUndefined();
    expect(await ledger.enqueue(forged, 1)).toBe(false);
    expect(await retryEvent(id)).toBe(false);
    expect(await ledger.claim(id, 'webhook', 'fixture-claim', 1)).toBe(false);
    expect(allowedCandidates(forged, [{ id: 'webhook' }], [])).toEqual([]);
    const target = { destinationId: 'webhook', accountId: 'fixture' };
    expect(
      classifyCandidate({ event: forged, jobs: [], receipts: [] }, target, {
        destination: registry.find((item) => item.id === 'webhook'),
        authorized: true,
        config: undefined,
        blocks: EMPTY_BLOCKLIST,
        graph: createMediaIdGraph([]),
      }),
    ).toEqual({ bucket: 'skippedDisabledOrUnauthorized' });
    expect(await ledger.getEvent(id)).toEqual(event);
  });
});

describe('ephemeral manual deletion reversal', () => {
  it('restores the exact deleted local row once, only under the same History revision', async () => {
    const event = await saved();
    const ledger = await applicationLedger();
    const receipt = await deleteManualHistory(event, today);
    expect(receipt).toMatchObject({ event, removedAt: today });
    expect(await ledger.getEvent(id)).toBeUndefined();
    expect(await undoManualHistoryDeletion(receipt!, today + 1)).toBe(true);
    expect(await ledger.getEvent(id)).toEqual(event);
    expect(await ledger.dueJobs(Number.MAX_SAFE_INTEGER)).toEqual([]);
    await deleteHistoryEntry(id);
    expect(await undoManualHistoryDeletion(receipt!, today + 2)).toBe(false);
    expect(await ledger.getEvent(id)).toBeUndefined();
  });

  it.each([
    'expiration',
    'backward clock',
    'clear all',
    'another History change',
    'missing fence',
  ] as const)('cannot resurrect a deleted manual row after %s', async (scenario) => {
    const event = await saved();
    const ledger = await applicationLedger();
    const receipt = await deleteManualHistory(event, today);
    expect(receipt).toBeDefined();
    let now = today + 1;
    if (scenario === 'expiration') now = today + MANUAL_HISTORY_UNDO_MS;
    if (scenario === 'backward clock') now = today - 1;
    if (scenario === 'clear all') await ledger.clear();
    if (scenario === 'another History change') await saved(draft, { id: otherId });
    const candidate = scenario === 'missing fence' ? { ...receipt!, revision: NaN } : receipt!;
    expect(await undoManualHistoryDeletion(candidate, now)).toBe(false);
    expect(await ledger.getEvent(id)).toBeUndefined();
    expect(await ledger.dueJobs(Number.MAX_SAFE_INTEGER)).toEqual([]);
  });

  it('will not delete using an outdated row or a nonmanual source', async () => {
    const before = await saved();
    const result = await saveManualHistory(
      { ...draft, title: 'Current title' },
      {
        id,
        expectedBasis: manualHistoryBasis(before),
      },
      today,
    );
    expect(result.status).toBe('saved');
    expect(await deleteManualHistory(before, today)).toBeUndefined();
    expect(
      await deleteManualHistory(
        {
          ...before,
          id: 'tracked-entry',
          state: { ...before.state, connectorId: 'generic-video' },
        },
        today,
      ),
    ).toBeUndefined();
    expect((await (await applicationLedger()).getEvent(id))?.state.rawTitle).toBe('Current title');
  });
});
