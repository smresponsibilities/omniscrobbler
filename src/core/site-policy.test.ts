import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { browser } from 'wxt/browser';
vi.mock('wxt/browser', async () => {
  const { fakeStorage } = await import('../test/fake-storage');
  return { browser: { storage: fakeStorage() } };
});
import type { ScrobbleEvent } from '../types';
import {
  allowedCandidates,
  policyFor,
  loadSitePolicies,
  removeSitePolicy,
  saveSitePolicy,
  SitePolicyConflictError,
  restrictThresholds,
  sitePolicies,
  siteOrigin,
} from './site-policy';
import { DEFAULT_THRESHOLDS } from './tracker';
const event = { state: { url: 'https://example.com/watch' } } as ScrobbleEvent;
const backends = [{ id: 'trakt' }, { id: 'anilist' }];
beforeEach(async () => {
  await browser.storage.local.clear();
  const locks = new Map<string, Promise<unknown>>();
  vi.stubGlobal('navigator', {
    locks: {
      request<T>(key: string, run: () => Promise<T>): Promise<T> {
        const next = (locks.get(key) ?? Promise.resolve()).then(run);
        locks.set(
          key,
          next.catch(() => {}),
        );
        return next;
      },
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('reviewed site policy writes', () => {
  it('does not restore inherited routing through a stale update, removal or duplicate create', async () => {
    const inherited = { origin: 'https://example.com' };
    const local = { ...inherited, destinations: [] };
    const peer = { ...local, origin: 'https://example.com:8443' };
    await saveSitePolicy(inherited);
    await saveSitePolicy(peer);
    await saveSitePolicy(local, inherited);

    await expect(
      saveSitePolicy({ ...inherited, thresholds: { readingDwellSeconds: 120 } }, inherited),
    ).rejects.toBeInstanceOf(SitePolicyConflictError);
    await expect(removeSitePolicy(inherited)).rejects.toBeInstanceOf(SitePolicyConflictError);
    await expect(saveSitePolicy(inherited)).rejects.toBeInstanceOf(SitePolicyConflictError);
    await expect(saveSitePolicy(peer, inherited)).rejects.toThrow('Invalid site policy');
    expect(await loadSitePolicies()).toEqual([local, peer]);
    expect(allowedCandidates(event, backends, await loadSitePolicies())).toEqual([]);

    const updated = { ...local, thresholds: { readingDwellSeconds: 120 } };
    await saveSitePolicy(updated, local);
    await expect(removeSitePolicy(local)).rejects.toBeInstanceOf(SitePolicyConflictError);
    await removeSitePolicy(updated);
    expect(await loadSitePolicies()).toEqual([peer]);
  });

  it('serializes competing create-only requests and does not fall back to a realm-only lock', async () => {
    const local = { origin: 'https://example.com', destinations: [] };
    const outcomes = await Promise.allSettled([
      saveSitePolicy(local),
      saveSitePolicy({ origin: local.origin }),
    ]);
    expect(outcomes.map((result) => result.status)).toEqual(['fulfilled', 'rejected']);
    vi.stubGlobal('navigator', {});
    await expect(removeSitePolicy(local)).rejects.toThrow('Cross-tab locking');
    expect(await loadSitePolicies()).toEqual([local]);
  });
});

describe('site policies', () => {
  it('is exact-origin, never inherits between subdomains, schemes or ports', () => {
    const rule = { origin: 'https://example.com', destinations: [] };
    expect(siteOrigin('https://example.com/watch?secret=1')).toBe(rule.origin);
    expect(siteOrigin('https://user:pass@example.com')).toBeUndefined();
    expect(policyFor('https://sub.example.com', [rule])).toBeUndefined();
    expect(policyFor('http://example.com', [rule])).toBeUndefined();
    expect(policyFor('https://example.com:8443', [rule])).toBeUndefined();
    expect(allowedCandidates(event, backends, [rule])).toEqual([]);
  });
  it('never automatically routes custom connector records to any backend', () => {
    expect(
      allowedCandidates(
        { ...event, state: { ...event.state, connectorId: 'custom-video' } },
        backends,
        [],
      ),
    ).toEqual([]);
  });
  it('intersects configured routing with frozen intent', () => {
    const rule = { origin: 'https://example.com', destinations: ['trakt'] };
    expect(allowedCandidates(event, backends, [rule])).toEqual([{ id: 'trakt' }]);
    expect(allowedCandidates({ ...event, destinationIds: ['anilist'] }, backends, [rule])).toEqual(
      [],
    );
    expect(allowedCandidates(event, backends, [])).toEqual(backends);
  });
  it('cannot lower global safeguards and rejects invalid data', () => {
    expect(
      restrictThresholds(DEFAULT_THRESHOLDS, {
        origin: 'https://example.com',
        thresholds: { videoThreshold: 0.1, readingDwellSeconds: 120 },
      }),
    ).toEqual({ ...DEFAULT_THRESHOLDS, readingDwellSeconds: 120 });
    expect(() =>
      sitePolicies([{ origin: 'https://example.com', thresholds: { videoThreshold: Infinity } }]),
    ).toThrow();
    expect(() =>
      sitePolicies([{ origin: 'https://example.com' }, { origin: 'https://example.com' }]),
    ).toThrow();
  });
});
