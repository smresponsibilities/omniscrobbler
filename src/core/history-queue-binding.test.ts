import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScrobbleEvent } from '../types';
import type { LedgerJob, LedgerReceipt } from './ledger/ledger';

const store = vi.hoisted(() => new Map<string, unknown>());
vi.mock('wxt/browser', async () => ({
  browser: { storage: (await import('../test/fake-storage')).fakeStorage(store) },
}));

import {
  correctHistoryEntry,
  correctLocalMetadata,
  HistoryEditChanged,
  reviewHistoryEdit,
} from './history';
import type { PositionCorrection } from './confirmation';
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

async function edit(correction: PositionCorrection) {
  return correctHistoryEntry(series.id, correction, (await reviewHistoryEdit(series.id))!);
}

describe('history actions preserve frozen delivery evidence', () => {
  it('retains the original destination account on an ordinary queued edit', async () => {
    const ledger = await fixture(series, [job]);
    expect(await edit({ episode: 4 })).toMatchObject({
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
    expect(await edit({ episode: 8 })).toBeNull();
    expect(await ledger.getEvent(series.id)).toEqual(frozen);
    expect(await ledger.dueJobs(Number.MAX_SAFE_INTEGER)).toEqual([job]);
    const backfill = { ...job, backfill: { runId: 'planned', endpointFingerprint: 'fixture' } };
    await fixture(series, [backfill]);
    expect(await edit({ episode: 8 })).toBeNull();
    expect(await ledger.getEvent(series.id)).toEqual(series);
    expect(await ledger.dueJobs(Number.MAX_SAFE_INTEGER)).toEqual([backfill]);
  });

  it('does not restart the undo timer or jobs when submitted numbers were unchanged', async () => {
    const ledger = await fixture(series, [job]);
    expect(await edit({ season: 1, episode: 3 })).toEqual(series);
    expect(await ledger.getEvent(series.id)).toEqual(series);
    expect(await ledger.dueJobs(Number.MAX_SAFE_INTEGER)).toEqual([job]);
  });

  it('holds a queued numeric edit that the exact provider could not serialize', async () => {
    const ledger = await fixture(series, [job]);
    expect(await edit({ episode: 0 })).toBeNull();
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

describe('reviewed History correction transaction', () => {
  it('fails closed when a visible review is missing', async () => {
    const ledger = await fixture(series, [job]);
    expect(await correctHistoryEntry(series.id, { episode: 4 })).toBeNull();
    expect(await ledger.getEvent(series.id)).toEqual(series);
  });

  it('does not replay an old episode draft or renew undo after another tab saves; fresh review can save', async () => {
    const ledger = await fixture(series, [job]);
    const older = (await reviewHistoryEdit(series.id))!;
    expect(await edit({ episode: 6 })).toMatchObject({ state: { episode: 6 } });
    const newer = (await reviewHistoryEdit(series.id))!;
    await expect(correctHistoryEntry(series.id, { episode: 4 }, older)).rejects.toBeInstanceOf(
      HistoryEditChanged,
    );
    expect(await reviewHistoryEdit(series.id)).toEqual(newer);
    expect(await edit({ episode: 4 })).toMatchObject({ state: { episode: 4 } });
    expect(await ledger.dueJobs(Number.MAX_SAFE_INTEGER)).toMatchObject([
      { accountId: job.accountId, eventId: series.id, backendId: job.backendId },
    ]);
  });

  it.each(['account', 'claim', 'attempt', 'receipt', 'archive'] as const)(
    'rejects new %s evidence without changing an otherwise identical History row',
    async (changed) => {
      const ledger = await fixture(series, [job]);
      const review = (await reviewHistoryEdit(series.id))!;
      const receipt: LedgerReceipt = {
        eventId: series.id,
        backendId: 'simkl',
        accountId: 'fixture-evidence',
        outcome: 'failed',
        outcomeAt: 1200,
        attempts: 1,
      };
      await ledger.mutate(series.id, (prior) => ({
        ...prior,
        jobs:
          changed === 'account'
            ? [{ ...job, accountId: 'changed' }]
            : changed === 'claim'
              ? [{ ...job, status: 'inflight', claimToken: 'held', claimedAt: 1200 }]
              : changed === 'attempt'
                ? [{ ...job, attempts: 1, nextAttemptAt: 1200 }]
                : prior.jobs,
        receipts: changed === 'receipt' ? [receipt] : prior.receipts,
        ...(changed === 'archive' ? { archiveReceipts: [receipt] } : {}),
      }));
      const latest = (await reviewHistoryEdit(series.id))!;
      expect(latest.entry).toEqual(review.entry);
      await expect(correctHistoryEntry(series.id, { episode: 4 }, review)).rejects.toBeInstanceOf(
        HistoryEditChanged,
      );
      expect(await reviewHistoryEdit(series.id)).toEqual(latest);
    },
  );

  it('does not reschedule an active job when a fresh review contains archived outcomes', async () => {
    const ledger = await fixture(series, [job]);
    await ledger.mutate(series.id, (prior) => ({
      ...prior,
      archiveReceipts: [
        {
          eventId: series.id,
          backendId: 'simkl',
          accountId: 'prior-account',
          outcome: 'ok',
          outcomeAt: 1200,
          attempts: 1,
        },
      ],
    }));
    const review = (await reviewHistoryEdit(series.id))!;
    expect(review.hasArchivedReceipts).toBe(true);
    expect(await correctHistoryEntry(series.id, { episode: 5 }, review)).toBeNull();
    expect(await reviewHistoryEdit(series.id)).toEqual(review);
  });

  it('preserves a newer local title and source identity until an explicit fresh metadata review', async () => {
    const local: ScrobbleEvent = {
      ...series,
      destinationIds: [],
      resolved: undefined,
      status: 'pending',
    };
    await fixture(local, []);
    const older = (await reviewHistoryEdit(local.id))!;
    expect(
      await correctLocalMetadata(local.id, { title: 'New title', kind: 'movie' }, older),
    ).toMatchObject({ resolved: { title: 'New title' } });
    const latest = (await reviewHistoryEdit(local.id))!;
    await expect(
      correctLocalMetadata(local.id, { title: 'Old draft', kind: 'show' }, older),
    ).rejects.toBeInstanceOf(HistoryEditChanged);
    expect(await reviewHistoryEdit(local.id)).toEqual(latest);
    expect(
      await correctLocalMetadata(local.id, { title: 'Old draft', kind: 'show' }, latest),
    ).toMatchObject({
      state: { url: local.state.url },
      destinationIds: [],
      resolved: { title: 'Old draft', ids: {} },
    });
  });

  it('does not invalidate an edit because of a different occurrence or playback checkpoint', async () => {
    const ledger = await fixture(series, [job]);
    const review = (await reviewHistoryEdit(series.id))!;
    await ledger.mutate('different', (prior) => ({
      ...prior,
      event: { ...series, id: 'different' },
    }));
    expect(await correctHistoryEntry(series.id, { episode: 7 }, review)).toMatchObject({
      state: { episode: 7 },
    });
  });
});
