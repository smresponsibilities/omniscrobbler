import { describe, expect, it } from 'vitest';
import type { ScrobbleEvent } from '../types';
import {
  applyUnitRule,
  freezeDestinationUnits,
  inspectEpisodeDelivery,
  previewDestinationUnits,
  projectDestinationUnit,
  UNIT_NUMBER_REQUIRED,
  validUnitRule,
  type UnitRule,
} from './unit-rules';

const event: ScrobbleEvent = {
  id: 'fixture',
  state: {
    connectorId: 'fixture',
    kind: 'show',
    rawTitle: 'Series',
    url: 'https://example.com/watch/42',
    episode: 42,
    progress: 1,
    paused: false,
    capturedAt: 1000,
  },
  status: 'pending',
  attempts: 0,
  delivered: {},
  createdAt: 1000,
};
const rule: UnitRule = {
  hostname: 'example.com',
  title: 'Series',
  kind: 'show',
  first: 40,
  last: 52,
  targetFirst: 1,
  targetSeason: 3,
  createdAt: 500,
};

describe('explicit episode mapping', () => {
  it('converts a range and retains the observed unit without modifying the source', () => {
    const mapped = applyUnitRule(event, [rule]);
    expect(mapped.state).toMatchObject({ episode: 3, season: 3 });
    expect(mapped.capturedUnit?.episode).toBe(42);
    expect(event.state.episode).toBe(42);
    expect(applyUnitRule(mapped, [rule])).toBe(mapped);
  });

  it('fails closed on conflicting rules, wrong sources, titles or source seasons', () => {
    expect(applyUnitRule(event, [rule, { ...rule, targetFirst: 5 }])).toBe(event);
    expect(applyUnitRule(event, [{ ...rule, hostname: 'other.com' }])).toBe(event);
    expect(applyUnitRule(event, [{ ...rule, title: 'Another' }])).toBe(event);
    expect(applyUnitRule(event, [{ ...rule, sourceSeason: 2 }])).toBe(event);
  });

  it('never remaps started, manually corrected or older records', () => {
    expect(applyUnitRule(event, [{ ...rule, createdAt: 1001 }])).toBe(event);
    const started = { ...event, startedOnly: true };
    expect(applyUnitRule(started, [rule])).toBe(started);
    const corrected = { ...event, corrected: true };
    expect(applyUnitRule(corrected, [rule])).toBe(corrected);
  });

  it('rejects invalid ranges and season-less series targets', () => {
    expect(validUnitRule(rule)).toBe(true);
    expect(validUnitRule({ ...rule, last: 1 })).toBe(false);
    expect(validUnitRule({ ...rule, targetSeason: undefined })).toBe(false);
    expect(validUnitRule({ ...rule, targetFirst: -1 })).toBe(false);
  });
});

describe('destination-specific frozen episode mapping', () => {
  const resolved = {
    ...event,
    destinationIds: ['trakt', 'simkl'],
    resolved: {
      kind: 'show' as const,
      title: 'Series',
      ids: { trakt: 123, simkl: 456 },
      confidence: 1,
      source: 'user' as const,
    },
  };
  const trakt: UnitRule = { ...rule, destination: 'trakt', providerId: '123' };
  const simkl: UnitRule = { ...rule, destination: 'simkl', providerId: '456', targetFirst: 10 };
  it('preserves raw evidence and freezes different numbering for separate providers', () => {
    const frozen = {
      ...resolved,
      destinationUnits: freezeDestinationUnits(resolved, [trakt, simkl]),
    };
    expect(projectDestinationUnit(frozen, 'trakt').state).toMatchObject({ episode: 3, season: 3 });
    expect(projectDestinationUnit(frozen, 'simkl').state).toMatchObject({ episode: 12, season: 3 });
    expect(projectDestinationUnit(frozen, 'webhook').state.episode).toBe(42);
    expect(projectDestinationUnit(frozen, 'webhook').destinationUnits).toBeUndefined();
    expect(frozen.state.episode).toBe(42);
    expect(applyUnitRule(resolved, [trakt])).toBe(resolved);
  });
  it('previews valid mappings and conflicts before queueing', () => {
    const preview = previewDestinationUnits(resolved, [trakt, simkl]);
    expect(preview.conflicts).toEqual([]);
    expect(preview.units).toEqual(freezeDestinationUnits(resolved, [trakt, simkl]));
    const bad = previewDestinationUnits(resolved, [
      { ...simkl, providerId: '999' },
      { ...trakt, targetFirst: 2 },
    ]);
    expect(bad.units?.simkl).toBeUndefined();
    expect(bad.conflicts.map((item) => item.destination)).toEqual(['simkl']);
    const mismatch = previewDestinationUnits({ ...resolved, destinationIds: ['simkl'] }, [
      { ...simkl, providerId: '999' },
    ]);
    expect(mismatch.units).toBeUndefined();
    expect(mismatch.conflicts).toHaveLength(1);
  });
  it('rejects a conflicting identity or overlapping destination rules', () => {
    expect(() => freezeDestinationUnits(resolved, [{ ...trakt, providerId: '999' }])).toThrow();
    expect(() => freezeDestinationUnits(resolved, [trakt, { ...trakt, targetFirst: 2 }])).toThrow();
    expect(
      freezeDestinationUnits(
        { ...resolved, corrected: true, state: { ...resolved.state, season: 1 } },
        [trakt],
      ),
    ).toBeUndefined();
    const traktOnly = { ...resolved, destinationIds: ['trakt'] };
    const frozen = { ...traktOnly, destinationUnits: freezeDestinationUnits(traktOnly, [trakt]) };
    expect(() =>
      projectDestinationUnit(
        { ...frozen, resolved: { ...resolved.resolved, ids: { trakt: 999 } } },
        'trakt',
      ),
    ).toThrow();
  });
});

describe('fractional and special source units', () => {
  const source = {
    ...event,
    state: { ...event.state, kind: 'anime' as const, season: 0, episode: 6.5 },
    destinationIds: ['anilist', 'mal'],
    resolved: {
      kind: 'anime' as const,
      title: 'Series',
      ids: { anilist: 123, mal: 456 },
      confidence: 1,
      source: 'user' as const,
    },
  };
  const exact: UnitRule = {
    ...rule,
    kind: 'anime',
    sourceSeason: 0,
    targetSeason: undefined,
    first: 6.5,
    last: 6.5,
    targetFirst: 7,
    destination: 'anilist',
    providerId: '123',
  };
  const mal = { ...exact, destination: 'mal' as const, providerId: '456', targetFirst: 8 };
  it('never matches a fractional episode against an enclosing whole range', () => {
    const enclosing = { ...exact, first: 1, last: 12 };
    expect(previewDestinationUnits(source, [enclosing]).units).toBeUndefined();
    expect(() => freezeDestinationUnits(source, [enclosing])).toThrow(
      expect.objectContaining({ reason: UNIT_NUMBER_REQUIRED }),
    );
  });

  it('requires mappings for all intended whole-only destinations, without changing raw evidence', () => {
    expect(previewDestinationUnits(source, [exact]).units?.anilist).toMatchObject({ episode: 7 });
    expect(() => freezeDestinationUnits(source, [exact])).toThrow(
      expect.objectContaining({ reason: UNIT_NUMBER_REQUIRED }),
    );
    const frozen = { ...source, destinationUnits: freezeDestinationUnits(source, [exact, mal]) };
    expect(projectDestinationUnit(frozen, 'anilist').state.episode).toBe(7);
    expect(projectDestinationUnit(frozen, 'mal').state.episode).toBe(8);
    expect(frozen.state).toMatchObject({ episode: 6.5, season: 0 });
    expect(
      previewDestinationUnits({ ...source, state: { ...source.state, season: 1 } }, [exact]).units,
    ).toBeUndefined();
  });

  it('accepts only fractional singletons and positive whole destination units', () => {
    expect(validUnitRule(exact)).toBe(true);
    expect(validUnitRule({ ...exact, last: 6.75 })).toBe(false);
    expect(validUnitRule({ ...exact, first: 6.5001, last: 6.5001 })).toBe(false);
    expect(validUnitRule({ ...exact, targetFirst: 0 })).toBe(false);
    const special = {
      ...source,
      state: { ...source.state, episode: 0 },
      destinationIds: ['anilist'],
    };
    const explicit = { ...exact, first: 0, last: 0 };
    expect(() => freezeDestinationUnits(special, [])).toThrow(
      expect.objectContaining({ reason: UNIT_NUMBER_REQUIRED }),
    );
    expect(freezeDestinationUnits(special, [explicit])?.anilist?.episode).toBe(7);
  });
});

it('exposes required provider seasons before queueing, preserving season zero and rejecting missing values', () => {
  const base: ScrobbleEvent = {
    id: 'missing-season',
    createdAt: 1,
    attempts: 0,
    delivered: {},
    status: 'needs-confirmation',
    destinationIds: ['trakt', 'simkl'],
    resolved: {
      kind: 'show',
      title: 'Fixture',
      ids: { trakt: 3, simkl: 4 },
      confidence: 1,
      source: 'user',
    },
    state: {
      url: 'https://example.invalid/series',
      rawTitle: 'Fixture',
      kind: 'show',
      episode: 8,
      progress: 1,
      paused: false,
      connectorId: 'generic-video',
      capturedAt: 1,
    },
  };
  const preview = inspectEpisodeDelivery(base, []);
  expect(preview.reason).toBe('destination-unit-season-unmapped');
  expect(preview.rows.map((row) => row.reason)).toEqual([
    'Needs a whole season number. Season 0 is valid.',
    'Needs a whole season number. Season 0 is valid.',
  ]);
  expect(() => freezeDestinationUnits(base, [])).toThrow('whole season number');
  expect(
    inspectEpisodeDelivery({ ...base, state: { ...base.state, season: 0 } }, []).rows,
  ).toMatchObject([
    { season: 0, episode: 8 },
    { season: 0, episode: 8 },
  ]);
});
