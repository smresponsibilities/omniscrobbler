import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Backend, ScrobbleEvent } from '../types';
import type {
  CapabilityDestination,
  DestinationAccountBinding,
  DestinationCapabilities,
  DestinationDeliveryContext,
  DestinationReadContext,
} from './destination-contract';

const { store, consent } = vi.hoisted(() => ({
  store: new Map<string, unknown>(),
  consent: vi.fn(async (_feature: string) => true),
}));

vi.mock('wxt/browser', async () => ({
  browser: {
    storage: (await import('../test/fake-storage')).fakeStorage(store),
    permissions: { contains: async () => true },
  },
}));

vi.mock('../core/data-consent', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../core/data-consent')>()),
  hasDataConsent: consent,
}));

import { registry } from './index';
import { executeDestination } from './sdk-executor';
import { drain, enqueue, HttpError } from '../core/queue';
import { applicationLedger, applicationLedgerDatabase } from '../core/ledger/runtime';

function destination(backend: Backend): CapabilityDestination {
  const candidate = backend as Partial<CapabilityDestination>;
  if (!candidate.capabilities || !candidate.boundary) {
    throw new Error(`CS-099 missing capability boundary: ${backend.id}`);
  }
  return backend as CapabilityDestination;
}

function fixtureKind(backend: Backend) {
  const kind = backend.supports[0];
  if (!kind) throw new Error('Fixture backend has no supported media kind');
  return kind;
}

function event(backend: Backend): ScrobbleEvent {
  const kind = fixtureKind(backend);
  return {
    id: 'fixture-occurrence',
    state: {
      connectorId: 'fixture',
      kind,
      url: 'https://example.invalid/watch?private=QUERY_SECRET#FRAGMENT_SECRET',
      rawTitle: 'Fixture title',
      season: 1,
      episode: 2,
      chapter: 3,
      progress: 1,
      paused: false,
      capturedAt: 1800000000000,
    },
    resolved: {
      kind,
      title: 'Fixture title',
      ids: {
        tmdb: 101,
        imdb: 'tt0000101',
        tvdb: 102,
        trakt: 103,
        simkl: 104,
        anilist: 105,
        mal: 106,
        kitsu: 107,
        neodb: 'fixture-neodb',
        hardcover: 108,
      },
      source: 'user',
      confidence: 1,
    },
    status: 'queued',
    attempts: 2,
    createdAt: 1800000000000,
    delivered: { other: 'ok' },
    destinationIds: ['PRIVATE_DESTINATION'],
    lastError: 'PRIVATE_LEDGER_ERROR',
    backendRetry: { other: { attempts: 1, lastError: 'PRIVATE_RETRY_ERROR' } },
  };
}

const URL = 'https://fixture.invalid/scrobble';
const ACCOUNT_A = 'fixture-account-a';
const ACCOUNT_B = 'fixture-account-b';
const NOW = 1800000000000;

async function fingerprint(url: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(url));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function configure(accountId = ACCOUNT_A, url = URL, approvedUrl = url) {
  const binding: DestinationAccountBinding = {
    accountId,
    approvedEndpointFingerprint: await fingerprint(approvedUrl),
  };
  store.set('backends:webhook', { ...binding, url });
}

const capabilities: DestinationCapabilities = {
  authMode: 'custom-headers',
  availability: 'active',
  connectionAvailability: 'active',
  uiAuthKind: 'webhook-config',
  endpointKind: 'configured',
  supportsHighWater: false,
  supportsIdempotencyKey: false,
  maxBatchSize: 1,
  consentFeature: 'tracker',
  needsResolution: true,
  selfHosted: true,
  errorTaxonomy: {
    preflightNetwork: 'retry',
    ambiguousMutation: 'uncertain',
    capacity: 'paused',
    authentication: 'paused',
    invalidPayload: 'failed',
  },
};

function fixture(overrides: Partial<DestinationCapabilities> = {}) {
  const body = JSON.stringify({ title: 'Fixture title' });
  const legacy = vi.fn(async () => {});
  const preflight = vi.fn(async (_event: Readonly<ScrobbleEvent>, _ctx: DestinationReadContext) => {
    expect(_ctx).not.toHaveProperty('mutate');
  });
  const deliver = vi.fn(
    async (_event: Readonly<ScrobbleEvent>, ctx: DestinationDeliveryContext) => {
      await ctx.mutate({ url: URL, method: 'POST', contentType: 'application/json', body });
    },
  );
  const adapter: CapabilityDestination = {
    id: 'webhook',
    supports: ['movie'],
    isConnected: async () => true,
    connect: async () => {},
    disconnect: async () => {},
    search: async () => [],
    scrobble: legacy,
    capabilities: { ...capabilities, ...overrides },
    boundary: {
      preflight,
      deliver,
      classifyFailure: () => ({
        disposition: 'uncertain',
        preserveHistory: true,
        mutationAllowed: false,
      }),
    },
  };
  return { adapter, legacy, preflight, deliver, body };
}

async function seed(backend: Backend, overrides: Partial<ScrobbleEvent> = {}) {
  const row = {
    ...event(backend),
    status: 'pending' as const,
    attempts: 0,
    delivered: {},
    destinationIds: [backend.id],
    ...overrides,
  };
  store.set('history', [row]);
  const ledger = await applicationLedger();
  expect(await enqueue({ ...row, status: 'queued' }, 0)).toBeDefined();
  return { ledger, row };
}

beforeEach(() => {
  store.clear();
  consent.mockReset();
  consent.mockResolvedValue(true);
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('{}')),
  );
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe.each(registry)('CS-099 registered adapter: $id', (backend) => {
  it('declares a typed descriptor and the actual SDK delivery boundary', () => {
    const { capabilities: caps, boundary } = destination(backend);
    expect([
      'none',
      'oauth-device',
      'oauth-redirect',
      'api-token',
      'userkey-digest',
      'secret-url',
      'custom-headers',
    ]).toContain(caps.authMode);
    expect(['active', 'disabled']).toContain(caps.availability);
    expect(['active', 'disabled']).toContain(caps.connectionAvailability);
    expect([
      'disabled',
      'device-code',
      'oauth-redirect',
      'personal-access-token',
      'instance-oauth',
      'instance-api-token',
      'kosync-userkey',
      'webhook-config',
      'secret-endpoint',
    ]).toContain(caps.uiAuthKind);
    expect(['fixed', 'configured']).toContain(caps.endpointKind);
    expect(typeof caps.supportsHighWater).toBe('boolean');
    expect(typeof caps.supportsIdempotencyKey).toBe('boolean');
    expect(Number.isSafeInteger(caps.maxBatchSize)).toBe(true);
    expect(caps.maxBatchSize).toBeGreaterThan(0);
    expect(caps.needsResolution).toBe(backend.needsResolution !== false);
    expect(typeof boundary.deliver).toBe('function');
    expect(boundary).not.toHaveProperty('encode');
  });

  it('declares conservative error taxonomy', () => {
    expect(destination(backend).capabilities.errorTaxonomy).toEqual(capabilities.errorTaxonomy);
  });

  it('distinguishes proven preflight failure from ambiguous dispatch', () => {
    const { boundary } = destination(backend);
    for (const phase of ['before-mutation', 'possibly-dispatched'] as const) {
      expect(boundary.classifyFailure({ kind: 'network', phase })).toEqual({
        disposition: phase === 'before-mutation' ? 'retry' : 'uncertain',
        preserveHistory: true,
        mutationAllowed: false,
      });
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it('classifies capacity without authorizing destructive recovery', () => {
    expect(destination(backend).boundary.classifyFailure({ kind: 'capacity' })).toEqual({
      disposition: 'paused',
      preserveHistory: true,
      mutationAllowed: false,
    });
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('CS-099 auth and form boundaries', () => {
  function byId(id: string) {
    const backend = registry.find((entry) => entry.id === id);
    if (!backend) throw new Error(`Missing registered adapter: ${id}`);
    return destination(backend).capabilities;
  }

  it('does not revive Kitsu ROPC or disabled NeoDB authorization', () => {
    expect(byId('kitsu')).toMatchObject({
      availability: 'disabled',
      connectionAvailability: 'disabled',
      uiAuthKind: 'disabled',
    });
    expect(byId('neodb')).toMatchObject({ connectionAvailability: 'disabled' });
  });

  it('distinguishes KOSync userkey from Hardcover PAT and instance token forms', () => {
    expect(byId('kosync')).toMatchObject({
      authMode: 'userkey-digest',
      uiAuthKind: 'kosync-userkey',
    });
    expect(byId('hardcover')).toMatchObject({
      authMode: 'api-token',
      uiAuthKind: 'personal-access-token',
    });
  });
});

describe('SDK credential reauthorization', () => {
  it('uses the current credentials at both read and mutation boundaries', async () => {
    const { adapter, preflight } = fixture();
    preflight.mockImplementation(async (_event, context) => {
      await context.read(URL);
    });
    const old = { accountId: ACCOUNT_A, endpoint: URL, headers: { Authorization: 'Bearer old' } };
    const current = { ...old, headers: { Authorization: 'Bearer current' } };
    const outcome = await executeDestination(adapter, event(adapter), old, async () => current);
    expect(outcome).toEqual({ outcome: 'ok' });
    const calls = vi.mocked(fetch).mock.calls;
    expect(calls).toHaveLength(2);
    for (const [, init] of calls) {
      expect(new Headers(init?.headers).get('authorization')).toBe('Bearer current');
    }
  });
});

describe('SDK mutation outcome fencing', () => {
  const account = { accountId: ACCOUNT_A, endpoint: URL, headers: {} };

  it('honors a direct 429 and records the provider backoff before returning retry', async () => {
    const { adapter } = fixture();
    const defer = vi.fn(async (_header: string) => {});
    vi.mocked(fetch).mockResolvedValueOnce(
      new Response('', { status: 429, headers: { 'Retry-After': '120' } }),
    );
    const outcome = await executeDestination(
      adapter,
      event(adapter),
      account,
      async () => account,
      undefined,
      defer,
    );
    expect(outcome).toMatchObject({ outcome: 'retry', restoreAttempt: false });
    expect(defer).toHaveBeenCalledExactlyOnceWith('120');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    [408, undefined, 'uncertain'],
    [403, { authFailed: true }, 'failed'],
    [401, undefined, 'failed'],
  ] as const)('classifies HTTP %s with %j as %s', async (status, options, expected) => {
    const { adapter, deliver } = fixture();
    const scoped = { ...adapter, requestPolicy: () => 'mutation' as const };
    vi.mocked(fetch).mockResolvedValueOnce(new Response('', { status }));
    deliver.mockImplementation(async (_event, context) => {
      await context.request(URL, { method: 'POST', body: '{}' });
      throw new HttpError(status, 'Fixture failure', undefined, options);
    });
    const outcome = await executeDestination(scoped, event(scoped), account, async () => account);
    expect(outcome).toMatchObject({ outcome: expected, restoreAttempt: false });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([403, 429, 500])(
    'preserves uncertain delivery when a later mutation returns %s',
    async (status) => {
      const { adapter, deliver, body } = fixture();
      const scoped = { ...adapter, requestPolicy: () => 'mutation' as const };
      vi.mocked(fetch)
        .mockResolvedValueOnce(new Response('', { status: 200 }))
        .mockResolvedValueOnce(new Response('', { status }));
      deliver.mockImplementation(async (_event, context) => {
        await context.mutate({ url: URL, method: 'POST', contentType: 'application/json', body });
        await context.request(URL, { method: 'POST', body });
        throw new HttpError(status, 'Fixture failure', undefined, { retryable: false });
      });
      const outcome = await executeDestination(scoped, event(scoped), account, async () => account);
      expect(outcome).toMatchObject({ outcome: 'uncertain', restoreAttempt: false });
      expect(fetch).toHaveBeenCalledTimes(2);
    },
  );

  it('does not retry a 429 if persisting the provider backoff fails', async () => {
    const { adapter } = fixture();
    vi.mocked(fetch).mockResolvedValueOnce(new Response('', { status: 429 }));
    const outcome = await executeDestination(
      adapter,
      event(adapter),
      account,
      async () => account,
      undefined,
      async () => {
        throw new Error('Storage unavailable');
      },
    );
    expect(outcome).toMatchObject({ outcome: 'uncertain', restoreAttempt: false });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe('CS-099 real queue and ledger safety boundary', () => {
  it('never replays an acknowledged mutation when committing its receipt is interrupted', async () => {
    await configure();
    const { adapter } = fixture();
    const { ledger, row } = await seed(adapter);
    const add = IDBObjectStore.prototype.add;
    let interrupted = false;
    const spy = vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (
      this: IDBObjectStore,
      value: unknown,
      key?: IDBValidKey,
    ) {
      const request = add.call(this, value, key);
      if (this.name === 'receipts') {
        request.addEventListener(
          'success',
          () => {
            interrupted = true;
            this.transaction.abort();
          },
          { once: true },
        );
      }
      return request;
    });
    try {
      await expect(drain([adapter], NOW)).rejects.toBeDefined();
    } finally {
      spy.mockRestore();
    }
    expect(interrupted).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(1);
    const [claim] = await ledger.jobPage('inflight', Number.MAX_SAFE_INTEGER);
    expect(claim?.claimToken).toBeTruthy();
    (await applicationLedgerDatabase()).close();
    await drain([adapter], NOW + 1000, { force: true });
    expect(await ledger.getEvent(row.id)).toMatchObject({
      status: 'failed',
      delivered: { webhook: 'uncertain' },
    });
    expect(await ledger.jobPage('inflight', Number.MAX_SAFE_INTEGER)).toEqual([]);
    expect(
      await ledger.settle(row.id, adapter.id, claim!.claimToken!, {
        outcome: 'ok',
        outcomeAt: NOW + 2000,
      }),
    ).toBe(false);
    await drain([adapter], NOW + 3000, { force: true });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('fails closed when an abandoned claim cannot be recovered and retries recovery later', async () => {
    await configure();
    const { adapter } = fixture();
    const { ledger, row } = await seed(adapter);
    expect(await ledger.claim(row.id, adapter.id, 'orphan', NOW, true, ACCOUNT_A)).toBe(true);
    const recover = vi.spyOn(ledger, 'recoverAbandonedClaim').mockResolvedValue(false);
    try {
      await expect(drain([adapter], NOW + 1000)).rejects.toThrow('recovery made no progress');
      expect(recover).toHaveBeenCalledTimes(1);
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      recover.mockRestore();
    }
    await drain([adapter], NOW + 2000);
    expect(await ledger.getEvent(row.id)).toMatchObject({
      delivered: { webhook: 'uncertain' },
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('stamps the active account at actual enqueue, before a future account switch', async () => {
    await configure();
    const { adapter } = fixture();
    const { ledger, row } = await seed(adapter);
    expect(await ledger.jobPage('pending', Number.MAX_SAFE_INTEGER)).toEqual([
      expect.objectContaining({ eventId: row.id, backendId: adapter.id, accountId: ACCOUNT_A }),
    ]);
  });

  it('blocks Account A delivery after reconnecting B without rewriting the queued account', async () => {
    await configure();
    const { adapter, legacy, deliver } = fixture();
    const { ledger, row } = await seed(adapter);
    await configure(ACCOUNT_B);
    await drain([adapter], NOW);
    expect(legacy).not.toHaveBeenCalled();
    expect(deliver).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(await ledger.jobPage('pending', Number.MAX_SAFE_INTEGER)).toEqual([
      expect.objectContaining({ eventId: row.id, accountId: ACCOUNT_A, attempts: 0 }),
    ]);
    expect(await ledger.getEvent(row.id)).toMatchObject({ id: row.id, status: 'queued' });
  });

  it('uses capability-selected consent and blocks before any provider preflight', async () => {
    await configure();
    const { adapter, legacy, preflight, deliver } = fixture();
    await seed(adapter);
    consent.mockImplementation(async (feature) => feature !== 'tracker');
    await drain([adapter], NOW);
    expect(consent).toHaveBeenCalledWith('tracker');
    expect(legacy).not.toHaveBeenCalled();
    expect(preflight).not.toHaveBeenCalled();
    expect(deliver).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('rejects an endpoint changed without new approval, even for the same account', async () => {
    await configure();
    const { adapter, legacy, preflight } = fixture();
    await seed(adapter);
    await configure(ACCOUNT_A, 'https://unapproved.invalid/scrobble', URL);
    await drain([adapter], NOW);
    expect(legacy).not.toHaveBeenCalled();
    expect(preflight).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    { maxBatchSize: 0 },
    { maxBatchSize: Number.NaN },
    { availability: 'disabled' as const },
  ])('rejects malformed or disabled capability descriptor %j', async (overrides) => {
    await configure();
    const { adapter, legacy, deliver } = fixture(overrides);
    await seed(adapter);
    await drain([adapter], NOW);
    expect(legacy).not.toHaveBeenCalled();
    expect(deliver).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('does not dispatch an unsupported media kind', async () => {
    await configure();
    const { adapter, legacy, deliver } = fixture();
    const source = event(adapter);
    await seed(adapter, { state: { ...source.state, kind: 'novel' } });
    await drain([adapter], NOW);
    expect(legacy).not.toHaveBeenCalled();
    expect(deliver).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('blocks missing required resolution before provider checks', async () => {
    await configure();
    const { adapter, legacy, preflight } = fixture();
    await seed(adapter, { resolved: undefined });
    await drain([adapter], NOW);
    expect(legacy).not.toHaveBeenCalled();
    expect(preflight).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('rechecks account after provider preflight and before the first mutation', async () => {
    await configure();
    const { adapter, legacy, preflight } = fixture();
    const { ledger, row } = await seed(adapter);
    preflight.mockImplementationOnce(async () => {
      await configure(ACCOUNT_B);
    });
    await drain([adapter], NOW);
    expect(preflight).toHaveBeenCalledTimes(1);
    expect(legacy).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(await ledger.jobPage('pending', Number.MAX_SAFE_INTEGER)).toEqual([
      expect.objectContaining({ eventId: row.id, accountId: ACCOUNT_A }),
    ]);
  });

  it('positive control sends the exact serialized mutation through the SDK transport', async () => {
    await configure();
    const { adapter, legacy, preflight, deliver, body } = fixture();
    const { ledger, row } = await seed(adapter);
    await drain([adapter], NOW);
    expect(legacy).not.toHaveBeenCalled();
    expect(preflight).toHaveBeenCalledTimes(1);
    expect(preflight.mock.calls[0]?.[1]).not.toHaveProperty('mutate');
    expect(deliver).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ method: 'POST', body }),
    );
    const sent = vi.mocked(fetch).mock.calls[0]?.[1]?.body;
    expect(sent).toBe(body);
    expect(sent).not.toContain('QUERY_SECRET');
    expect(sent).not.toContain('FRAGMENT_SECRET');
    expect(sent).not.toContain('PRIVATE_LEDGER_ERROR');
    expect(await ledger.getEvent(row.id)).toMatchObject({
      delivered: { webhook: 'ok' },
    });
  });
});

describe('CS-099 self-hosted target: provisional Ryot', () => {
  function ryot(): CapabilityDestination {
    const backend = registry.find((entry) => entry.id === 'ryot');
    if (!backend) throw new Error('CS-099 Ryot adapter not registered (intentional red-first)');
    return destination(backend);
  }

  it('declares only the provisional movie/show scope and no assumed deduplication', () => {
    const backend = ryot();
    expect(backend.supports).toEqual(['movie', 'show']);
    expect(backend.capabilities).toMatchObject({
      selfHosted: true,
      endpointKind: 'configured',
      supportsIdempotencyKey: false,
      supportsHighWater: false,
      maxBatchSize: 1,
      needsResolution: true,
    });
  });

  it('uses an explicit instance form independent of authentication mode', () => {
    expect(['secret-endpoint', 'instance-api-token']).toContain(ryot().capabilities.uiAuthKind);
  });
});
