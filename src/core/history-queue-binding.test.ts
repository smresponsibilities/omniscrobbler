import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScrobbleEvent } from '../types';
import type { LedgerJob, LedgerReceipt } from './ledger/ledger';

const store = vi.hoisted(() => new Map<string, unknown>());
vi.mock('wxt/browser', async () => ({
  browser: { storage: (await import('../test/fake-storage')).fakeStorage(store) },
}));

import { correctHistoryEntry } from './history';
import { applicationLedger } from './ledger/runtime';
import { retryEvent } from './queue';

const series: ScrobbleEvent = {
  id: 'fixture',
  createdAt: 1000,
  attempts: 0,
  delivered: {},
  status: 'queued',
  destinationIds: ['simkl'],
  state: {
    connectorId: 'generic-video',
    url: 'https://example.invalid/fixture',
    rawTitle: 'Synthetic',
    kind: 'show',
    season: 1,
    episode: 3,
    progress: 1,
    paused: false,
    capturedAt: 1000,
  },
  resolved: { kind: 'show', title: 'Synthetic', ids: { simkl: 42 }, confidence: 1, source: 'user' },
};
const job: LedgerJob = {
  eventId: series.id,
  backendId: 'simkl',
  accountId: 'reviewed-original-account',
  status: 'pending',
  attempts: 0,
  nextAttemptAt: 1000,
};

beforeEach(() => {
  store.clear();
  store.set('backends:simkl', { accountId: 'new-current-account' });
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
});
afterEach(() => vi.unstubAllGlobals());

async function fixture(event: ScrobbleEvent, jobs: LedgerJob[], receipts: LedgerReceipt[] = []) {
  const ledger = await applicationLedger();
  expect(await ledger.mutate(event.id, (prior) => ({ ...prior, event, jobs, receipts }))).toBe(
    true,
  );
  return ledger;
}

describe('history actions preserve frozen delivery evidence', () => {
  it('retains the original destination account on an ordinary queued edit', async () => {
    const ledger = await fixture(series, [job]);
    expect(await correctHistoryEntry(series.id, { episode: 4 })).toMatchObject({
      status: 'queued',
      state: { season: 1, episode: 4 },
    });
    expect(await ledger.dueJobs(Number.MAX_SAFE_INTEGER)).toMatchObject([
      { eventId: series.id, accountId: 'reviewed-original-account' },
    ]);
  });

  it('leaves planned and identity-bound backfill jobs untouched by History edits', async () => {
    const frozen = {
      ...series,
      destinationUnits: { simkl: { episode: 9, season: 2, providerId: '42' } },
    };
    const ledger = await fixture(frozen, [job]);
    expect(await correctHistoryEntry(series.id, { episode: 8 })).toBeNull();
    expect(await ledger.getEvent(series.id)).toEqual(frozen);
    expect(await ledger.dueJobs(Number.MAX_SAFE_INTEGER)).toEqual([job]);
    const backfill = { ...job, backfill: { runId: 'planned', endpointFingerprint: 'fixture' } };
    await fixture(series, [backfill]);
    expect(await correctHistoryEntry(series.id, { episode: 8 })).toBeNull();
    expect(await ledger.getEvent(series.id)).toEqual(series);
    expect(await ledger.dueJobs(Number.MAX_SAFE_INTEGER)).toEqual([backfill]);
  });

  it('does not restart the undo timer or jobs when submitted numbers were unchanged', async () => {
    const ledger = await fixture(series, [job]);
    expect(await correctHistoryEntry(series.id, { season: 1, episode: 3 })).toEqual(series);
    expect(await ledger.getEvent(series.id)).toEqual(series);
    expect(await ledger.dueJobs(Number.MAX_SAFE_INTEGER)).toEqual([job]);
  });

  it('holds a queued numeric edit that the exact provider could not serialize', async () => {
    const ledger = await fixture(series, [job]);
    expect(await correctHistoryEntry(series.id, { episode: 0 })).toBeNull();
    expect(await ledger.getEvent(series.id)).toEqual(series);
    expect(await ledger.dueJobs(Number.MAX_SAFE_INTEGER)).toEqual([job]);
  });

  it('retries a failed target against its recorded original account without replaying successful targets', async () => {
    const partial: ScrobbleEvent = {
      ...series,
      status: 'failed',
      destinationIds: ['simkl', 'trakt'],
      delivered: { simkl: 'failed', trakt: 'ok' },
    };
    const ledger = await fixture(
      partial,
      [],
      [
        {
          eventId: series.id,
          backendId: 'simkl',
          accountId: 'reviewed-original-account',
          outcome: 'failed',
          outcomeAt: 1000,
          attempts: 1,
        },
        {
          eventId: series.id,
          backendId: 'trakt',
          accountId: 'trakt-account',
          outcome: 'ok',
          outcomeAt: 1000,
          attempts: 1,
        },
      ],
    );
    expect(await retryEvent(series.id)).toBe(true);
    expect(await ledger.getEvent(series.id)).toMatchObject({ delivered: { trakt: 'ok' } });
    expect(await ledger.dueJobs(Number.MAX_SAFE_INTEGER)).toMatchObject([
      { eventId: series.id, backendId: 'simkl', accountId: 'reviewed-original-account' },
    ]);
  });
});
