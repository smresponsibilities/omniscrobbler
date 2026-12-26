import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ResolvedMedia, ScrobbleEvent } from '../types';

const fixture = vi.hoisted(() => ({
  storage: new Map<string, unknown>(),
  host: true,
  consent: true,
  fetch: vi.fn(),
}));

vi.mock('wxt/browser', async () => ({
  browser: { storage: (await import('../test/fake-storage')).fakeStorage(fixture.storage) },
}));
vi.mock('./site-registration', () => ({ isTrackingAllowed: async () => fixture.host }));
vi.mock('./data-consent', async (original) => ({
  ...(await original<typeof import('./data-consent')>()),
  hasDataConsent: async () => fixture.consent,
}));
vi.mock('../backends', () => ({
  registry: ['anilist', 'simkl'].map((id) => ({
    id,
    supports: ['anime'],
    capabilities: { consentFeature: 'tracker' },
    isConnected: async () => fixture.storage.has(`backends:${id}`),
  })),
  connectedBackends: async (rows: { isConnected(): Promise<boolean> }[]) =>
    (await Promise.all(rows.map(async (row) => ((await row.isConnected()) ? row : null)))).filter(
      Boolean,
    ),
}));

import { confirmChoice } from './confirmation';
import { applicationLedger } from './ledger/runtime';
import { decisionKey } from './resolver/cache';
import { UNIT_RULES_KEY } from './unit-rules';
import { previewEpisodeReview } from './unit-review';

const choice: ResolvedMedia = {
  kind: 'anime',
  title: 'Resolved fixture',
  ids: { anilist: 123, simkl: 456 },
  confidence: 1,
  source: 'search',
};
const item: ScrobbleEvent = {
  id: 'episode-review',
  state: {
    connectorId: 'generic-video',
    kind: 'anime',
    url: 'https://example.invalid/series',
    rawTitle: 'Fixture split episode',
    season: 0,
    episode: 6.5,
    progress: 1,
    paused: false,
    capturedAt: 100,
  },
  resolved: choice,
  attempts: 0,
  delivered: {},
  createdAt: 100,
  status: 'needs-confirmation',
  resolutionPending: false,
  lastError: 'destination-unit-unmapped',
  destinationIds: ['simkl', 'anilist'],
};

const exact = {
  destination: 'anilist',
  providerId: '123',
  hostname: 'example.invalid',
  title: 'Fixture split episode',
  kind: 'anime',
  sourceSeason: 0,
  first: 6.5,
  last: 6.5,
  targetFirst: 7,
  createdAt: 101,
};
const second = { ...exact, destination: 'simkl', providerId: '456', targetFirst: 12 };

beforeEach(async () => {
  fixture.storage.clear();
  fixture.host = true;
  fixture.consent = true;
  fixture.fetch.mockReset().mockRejectedValue(new Error('No external requests in preview'));
  vi.stubGlobal('fetch', fixture.fetch);
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  fixture.storage.set('history', [item]);
  fixture.storage.set('backends:anilist', { accountId: 'anilist-fixture' });
  fixture.storage.set('backends:simkl', { accountId: 'simkl-fixture' });
  await applicationLedger();
});

afterEach(() => vi.unstubAllGlobals());

async function unchanged() {
  const ledger = await applicationLedger();
  expect(await ledger.getEvent(item.id)).toEqual(item);
  expect(await ledger.dueJobs(Number.MAX_SAFE_INTEGER)).toEqual([]);
  expect(fixture.storage.get(decisionKey('alias', item.state))).toBeUndefined();
  expect(fixture.fetch).not.toHaveBeenCalled();
}

describe('per-destination episode review', () => {
  it('names the exact provider-identity conflict while showing the other destination’s mapping', async () => {
    fixture.storage.set(UNIT_RULES_KEY, [exact, { ...second, providerId: '999' }]);
    const result = await previewEpisodeReview(item.id);
    expect(result).toMatchObject({
      ready: false,
      rows: [
        { destination: 'anilist', providerId: '123', episode: 7, mapped: true },
        {
          destination: 'simkl',
          providerId: 456,
          ruleProviderId: '999',
          reason: 'Mapping provider identity does not match the resolved identity.',
        },
      ],
    });
    await unchanged();
  });

  it('does not treat an enclosing integer range as evidence for a fractional source', async () => {
    fixture.storage.set(UNIT_RULES_KEY, [exact, { ...second, first: 1, last: 12 }]);
    expect((await previewEpisodeReview(item.id))?.rows[1]).toMatchObject({
      destination: 'simkl',
      reason: expect.stringContaining('never rounded'),
    });
    await unchanged();
  });

  it('shows only the overlap conflict, not a guessed provider number', async () => {
    fixture.storage.set(UNIT_RULES_KEY, [exact, second, { ...second, targetFirst: 13 }]);
    expect((await previewEpisodeReview(item.id))?.rows[1]).toEqual({
      destination: 'simkl',
      mapped: false,
      providerId: 456,
      reason: 'Overlapping destination episode rules.',
    });
    await unchanged();
  });

  it.each(['rule', 'host', 'consent', 'account', 'site selection'] as const)(
    'rejects a stale approval after %s changes without rewriting History',
    async (cause) => {
      fixture.storage.set(UNIT_RULES_KEY, [exact, second]);
      const initial = await previewEpisodeReview(item.id);
      expect(initial?.ready).toBe(true);
      if (cause === 'rule')
        fixture.storage.set(UNIT_RULES_KEY, [exact, { ...second, targetFirst: 13 }]);
      if (cause === 'host') fixture.host = false;
      if (cause === 'consent') fixture.consent = false;
      if (cause === 'account')
        fixture.storage.set('backends:simkl', { accountId: 'different-account' });
      if (cause === 'site selection')
        fixture.storage.set('site-policy:v1', [
          { origin: 'https://example.invalid', destinations: ['anilist'] },
        ]);
      await expect(confirmChoice(item, choice, true, initial?.basis)).rejects.toThrow(
        'review changed',
      );
      await unchanged();
    },
  );

  it('rechecks the reviewed occurrence again inside the atomic queue transaction', async () => {
    fixture.storage.set(UNIT_RULES_KEY, [exact, second]);
    const view = await previewEpisodeReview(item.id, choice);
    expect(view?.ready).toBe(true);
    const ledger = await applicationLedger();
    const realEnqueue = ledger.enqueue.bind(ledger);
    const enqueue = vi.spyOn(ledger, 'enqueue').mockImplementationOnce(async (...args) => {
      await ledger.mutate(item.id, (prior) =>
        prior.event
          ? {
              ...prior,
              event: { ...prior.event, resolved: { ...choice, ids: { anilist: 345, simkl: 456 } } },
            }
          : null,
      );
      return realEnqueue(...args);
    });
    try {
      await expect(confirmChoice(item, choice, false, view?.basis)).rejects.toThrow(
        'review changed',
      );
      expect(await ledger.getEvent(item.id)).toMatchObject({
        status: 'needs-confirmation',
        resolved: { ids: { anilist: 345, simkl: 456 } },
      });
      expect(await ledger.dueJobs(Number.MAX_SAFE_INTEGER)).toEqual([]);
      expect(fixture.fetch).not.toHaveBeenCalled();
    } finally {
      enqueue.mockRestore();
    }
  });

  it('does not confirm from an old popup without a current preview, then queues exactly the reviewed mapping', async () => {
    fixture.storage.set(UNIT_RULES_KEY, [exact, second]);
    await expect(confirmChoice(item, choice)).rejects.toThrow('review changed');
    await unchanged();
    const current = await previewEpisodeReview(item.id, choice);
    expect(current?.ready).toBe(true);
    await confirmChoice(item, choice, true, current?.basis);
    const ledger = await applicationLedger();
    expect(await ledger.getEvent(item.id)).toMatchObject({
      status: 'queued',
      state: item.state,
      destinationUnits: {
        anilist: { episode: 7, providerId: '123' },
        simkl: { episode: 12, providerId: '456' },
      },
    });
    expect(
      (await ledger.dueJobs(Number.MAX_SAFE_INTEGER)).map((job) => job.backendId).sort(),
    ).toEqual(['anilist', 'simkl']);
    expect(fixture.storage.get(decisionKey('alias', item.state))).toBeUndefined();
    expect(fixture.fetch).not.toHaveBeenCalled();
  });
});
