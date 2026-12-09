import { describe, expect, it } from 'vitest';
import type { ScrobbleEvent } from '../types';
import {
  allowedCandidates,
  policyFor,
  restrictThresholds,
  sitePolicies,
  siteOrigin,
} from './site-policy';
import { DEFAULT_THRESHOLDS } from './tracker';
const event = { state: { url: 'https://example.com/watch' } } as ScrobbleEvent;
const backends = [{ id: 'trakt' }, { id: 'anilist' }];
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
