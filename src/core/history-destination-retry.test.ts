import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScrobbleEvent } from '../types';
import { readRequest } from './ledger/database';
import type { LedgerJob, LedgerReceipt } from './ledger/ledger';
import { applicationLedger, applicationLedgerDatabase } from './ledger/runtime';
import {
  queueHistoryDestinationRetry,
  reviewHistoryDeliveryRetry,
} from './history-destination-retry';

const settings = vi.hoisted(() => new Map<string, unknown>());
vi.mock('wxt/browser', async () => ({
  browser: { storage: (await import('../test/fake-storage')).fakeStorage(settings) },
}));

const now = 10000;
const id = 'historical-retry';
const event: ScrobbleEvent = {
  id,
  createdAt: 1000,
  attempts: 3,
  status: 'failed',
  delivered: {
    simkl: 'failed',
    trakt: 'failed',
    anilist: 'ok',
    mal: 'uncertain',
    webhook: 'failed',
  },
  destinationIds: ['simkl', 'trakt', 'anilist', 'mal', 'webhook'],
  destinationUnits: { simkl: { providerId: '42', season: 2, episode: 8 } },
  state: {
    connectorId: 'generic-video',
    kind: 'show',
    rawTitle: 'Fixture show',
    url: 'https://example.invalid/show',
    season: 1,
    episode: 3,
    progress: 1,
    paused: false,
    capturedAt: 1000,
  },
  resolved: {
    kind: 'show',
    title: 'Fixture show',
    ids: { simkl: 42 },
    source: 'user',
    confidence: 1,
  },
};

function receipt(backendId: string, outcome: LedgerReceipt['outcome']): LedgerReceipt {
  return {
    eventId: id,
    backendId,
    accountId: 'original-' + backendId,
    claimToken: 'normal-' + backendId,
    outcome,
    attempts: 3,
    outcomeAt: 2000,
    ...(outcome === 'failed' && backendId !== 'webhook'
      ? { retrySource: 'ordinary' as const }
      : {}),
  };
}

const receipts = [
  receipt('simkl', 'failed'),
  receipt('trakt', 'failed'),
  receipt('anilist', 'ok'),
  receipt('mal', 'uncertain'),
  receipt('webhook', 'failed'),
];

beforeEach(() => {
  settings.clear();
  settings.set('backends:simkl', { accountId: 'other-current-account' });
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
});
afterEach(() => vi.unstubAllGlobals());

async function loadReceipts() {
  return (await applicationLedgerDatabase()).transact<LedgerReceipt[]>(
    ['receipts'],
    'readonly',
    (tx, finish) =>
      readRequest(tx, tx.objectStore('receipts').index('byEventId').getAll(id), finish),
  );
}

describe('History retry targets stay bound to a single ordinary failed receipt', () => {
  it('does not consume a reviewed failed receipt after its origin is set to Local only', async () => {
    const ledger = await applicationLedger();
    expect(await ledger.mutate(id, (prior) => ({ ...prior, event, receipts }))).toBe(true);
    const target = (await reviewHistoryDeliveryRetry(id))?.targets.find(
      (row) => row.destinationId === 'trakt',
    );
    expect(target).toBeDefined();
    const saved = await loadReceipts();
    settings.set('site-policy:v1', [{ origin: 'https://example.invalid', destinations: [] }]);
    expect((await reviewHistoryDeliveryRetry(id))?.targets).toEqual([]);
    expect(await queueHistoryDestinationRetry(id, target!, now)).toBe(false);
    expect(await loadReceipts()).toEqual(saved);
    expect(await ledger.getEvent(id)).toEqual(event);
    expect(await ledger.dueJobs(Number.MAX_SAFE_INTEGER)).toEqual([]);
    settings.delete('site-policy:v1');
    expect(await queueHistoryDestinationRetry(id, target!, now)).toBe(true);
    expect(await ledger.dueJobs(Number.MAX_SAFE_INTEGER)).toMatchObject([
      { backendId: 'trakt', accountId: 'original-trakt' },
    ]);
  });

  it('queues one selected account and preserves other failed, successful and uncertain receipts', async () => {
    const ledger = await applicationLedger();
    const existing: LedgerJob = {
      eventId: id,
      backendId: 'ryot',
      accountId: 'other-pending-account',
      status: 'pending',
      nextAttemptAt: now + 40000,
      attempts: 3,
    };
    await ledger.mutate(id, (prior) => ({
      ...prior,
      event: { ...event, status: 'queued', undoUntil: now + 20 },
      jobs: [existing],
      receipts,
    }));
    const review = await reviewHistoryDeliveryRetry(id);
    expect(review).toMatchObject({
      targets: [{ destinationId: 'simkl' }, { destinationId: 'trakt' }],
      uncertain: true,
      held: true,
    });
    expect(await ledger.dueJobs(Number.MAX_SAFE_INTEGER)).toEqual([existing]);
    const selected = review!.targets[0]!;
    expect(
      await Promise.all([
        queueHistoryDestinationRetry(id, selected, now),
        queueHistoryDestinationRetry(id, selected, now),
      ]),
    ).toEqual([true, false]);
    const jobs = await ledger.dueJobs(Number.MAX_SAFE_INTEGER);
    expect(jobs).toEqual([
      {
        eventId: id,
        backendId: 'simkl',
        accountId: 'original-simkl',
        status: 'pending',
        attempts: 0,
        nextAttemptAt: now + 20,
      },
      existing,
    ]);
    expect(await loadReceipts()).toEqual(
      receipts
        .filter(({ backendId }) => backendId !== 'simkl')
        .sort((a, b) => a.backendId.localeCompare(b.backendId)),
    );
    expect(await ledger.getEvent(id)).toMatchObject({
      state: event.state,
      destinationUnits: event.destinationUnits,
      delivered: { trakt: 'failed', anilist: 'ok', mal: 'uncertain', webhook: 'failed' },
      undoUntil: now + 20,
    });
  });

  it.each(['receipt changed', 'row edited', 'row removed'] as const)(
    'rejects the stale review after %s without adding work',
    async (mutation) => {
      const ledger = await applicationLedger();
      await ledger.mutate(id, (prior) => ({ ...prior, event, receipts }));
      const target = (await reviewHistoryDeliveryRetry(id))!.targets[0]!;
      if (mutation === 'row removed') await ledger.delete(id);
      else
        await ledger.mutate(id, (prior) => ({
          ...prior,
          ...(mutation === 'receipt changed'
            ? {
                receipts: prior.receipts.map((row) =>
                  row.backendId === target.destinationId ? { ...row, outcomeAt: now } : row,
                ),
              }
            : { event: { ...event, state: { ...event.state, episode: 4 } } }),
        }));
      const retained = await loadReceipts();
      expect(await queueHistoryDestinationRetry(id, target, now)).toBe(false);
      expect(await ledger.dueJobs(Number.MAX_SAFE_INTEGER)).toEqual([]);
      expect(await loadReceipts()).toEqual(retained);
    },
  );

  it('does not promote backfill, legacy, unbound, or audited uncertain retry failures', async () => {
    const ledger = await applicationLedger();
    const jobs: LedgerJob[] = [
      {
        eventId: id,
        backendId: 'simkl',
        accountId: 'new',
        status: 'pending',
        attempts: 0,
        nextAttemptAt: 1000,
      },
      {
        eventId: id,
        backendId: 'trakt',
        accountId: 'new',
        status: 'pending',
        attempts: 0,
        nextAttemptAt: 1000,
        backfill: { runId: 'run', endpointFingerprint: 'fingerprint' },
      },
      { eventId: id, backendId: 'webhook', status: 'pending', attempts: 0, nextAttemptAt: 1000 },
      {
        eventId: id,
        backendId: 'mal',
        accountId: 'new',
        status: 'pending',
        attempts: 0,
        nextAttemptAt: 1000,
      },
    ];
    await ledger.mutate(id, (prior) => ({
      ...prior,
      event: { ...event, status: 'queued', delivered: {} },
      jobs,
    }));
    for (const job of jobs) {
      const token = job.backendId === 'mal' ? 'cs-102:audit-attempt' : 'normal-' + job.backendId;
      expect(await ledger.claim(id, job.backendId, token, now, false, job.accountId)).toBe(true);
      expect(
        await ledger.settle(id, job.backendId, token, { outcome: 'failed', outcomeAt: now }),
      ).toBe(true);
    }
    expect(
      (await loadReceipts()).filter((row) => row.retrySource).map((row) => row.backendId),
    ).toEqual(['simkl']);
    expect(await reviewHistoryDeliveryRetry(id)).toMatchObject({
      targets: [{ destinationId: 'simkl' }],
      uncertain: false,
      held: true,
    });
  });
});
