import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Backend, ScrobbleEvent } from '../types';
import type { CapabilityDestination, DestinationPreflight } from './destination-contract';

vi.mock('wxt/browser', async () => ({
  browser: {
    storage: (await import('../test/fake-storage')).fakeStorage(),
  },
}));

import { registry } from './index';

function destination(backend: Backend): CapabilityDestination {
  const candidate = backend as Partial<CapabilityDestination>;
  if (!candidate.capabilities || !candidate.boundary) {
    throw new Error(`CS-099 missing capability boundary: ${backend.id}`);
  }
  return backend as CapabilityDestination;
}

function preflight(backend: Backend): DestinationPreflight {
  return {
    kind: backend.supports[0],
    consentGranted: true,
    endpointApproved: true,
    authenticated: true,
    accountMatches: true,
    identityResolved: true,
    capacityAvailable: true,
  };
}

function event(backend: Backend): ScrobbleEvent {
  const kind = backend.supports[0];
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

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('Unexpected network in SDK test'))));
});

afterEach(() => {
  expect(fetch).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

describe.each(registry.map((backend) => [backend.id, backend] as const))(
  'CS-099 adapter conformance: %s',
  (_id, backend) => {
    it('declares conservative capabilities at the actual registered adapter boundary', () => {
      const { capabilities } = destination(backend);
      expect([
        'oauth-device',
        'oauth-redirect',
        'password',
        'api-token',
        'secret-url',
        'custom-headers',
      ]).toContain(capabilities.authMode);
      expect(typeof capabilities.supportsHighWater).toBe('boolean');
      expect(typeof capabilities.supportsIdempotencyKey).toBe('boolean');
      expect(Number.isSafeInteger(capabilities.maxBatchSize)).toBe(true);
      expect(capabilities.maxBatchSize).toBeGreaterThan(0);
      expect(capabilities.needsResolution).toBe(backend.needsResolution !== false);
      expect(capabilities.errorTaxonomy).toMatchObject({
        preflightNetwork: 'retry',
        ambiguousMutation: 'uncertain',
        capacity: 'paused',
        authentication: 'paused',
        invalidPayload: 'failed',
      });
    });

    it('fails closed on denied consent, endpoint, authentication and account mismatch', () => {
      const { boundary } = destination(backend);
      const input = preflight(backend);
      expect(boundary.preflight(input)).toEqual({ allowed: true });
      for (const [field, reason] of [
        ['consentGranted', 'consent'],
        ['endpointApproved', 'endpoint'],
        ['authenticated', 'authentication'],
        ['accountMatches', 'account'],
      ] as const) {
        expect(boundary.preflight({ ...input, [field]: false })).toEqual({
          allowed: false,
          reason,
        });
      }
      if (backend.needsResolution !== false) {
        expect(boundary.preflight({ ...input, identityResolved: false })).toEqual({
          allowed: false,
          reason: 'identity',
        });
      }
    });

    it('distinguishes proven preflight failure from ambiguous dispatch and preserves capacity', () => {
      const { boundary } = destination(backend);
      for (const phase of ['before-mutation', 'possibly-dispatched'] as const) {
        expect(boundary.classifyFailure({ kind: 'network', phase })).toEqual({
          disposition: phase === 'before-mutation' ? 'retry' : 'uncertain',
          preserveHistory: true,
          mutationAllowed: false,
        });
      }
      expect(boundary.preflight({ ...preflight(backend), capacityAvailable: false })).toEqual({
        allowed: false,
        reason: 'capacity',
      });
      expect(boundary.classifyFailure({ kind: 'capacity' })).toEqual({
        disposition: 'paused',
        preserveHistory: true,
        mutationAllowed: false,
      });
    });

    it('projects a nonempty provider payload without private ledger fields or URL secrets', () => {
      const { boundary } = destination(backend);
      const source = event(backend);
      const snapshot = structuredClone(source);
      const payload = boundary.encode(source);
      expect(Object.keys(payload).length).toBeGreaterThan(0);
      const json = JSON.stringify(payload);
      for (const secret of [
        'QUERY_SECRET',
        'FRAGMENT_SECRET',
        'PRIVATE_DESTINATION',
        'PRIVATE_LEDGER_ERROR',
        'PRIVATE_RETRY_ERROR',
        'backendRetry',
        'destinationIds',
      ]) {
        expect(json).not.toContain(secret);
      }
      expect(source).toEqual(snapshot);
    });
  },
);

describe('CS-099 first self-hosted target: Ryot candidate', () => {
  function ryot(): CapabilityDestination {
    const backend = registry.find((entry) => entry.id === 'ryot');
    if (!backend) throw new Error('CS-099 Ryot adapter not registered (intentional red-first)');
    return destination(backend);
  }

  it('advertises only the initial verified media scope and no assumed remote deduplication', () => {
    const backend = ryot();
    expect(backend.supports).toEqual(['movie', 'show']);
    expect(backend.capabilities).toMatchObject({
      selfHosted: true,
      authMode: 'secret-url',
      supportsIdempotencyKey: false,
      supportsHighWater: false,
      maxBatchSize: 1,
      needsResolution: true,
    });
  });

  it('denies unapproved endpoints and missing resolved identity before dispatch', () => {
    const backend = ryot();
    const input = preflight(backend);
    expect(backend.boundary.preflight({ ...input, endpointApproved: false })).toEqual({
      allowed: false,
      reason: 'endpoint',
    });
    expect(backend.boundary.preflight({ ...input, identityResolved: false })).toEqual({
      allowed: false,
      reason: 'identity',
    });
  });
});
