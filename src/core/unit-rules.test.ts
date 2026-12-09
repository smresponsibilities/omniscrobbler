import { describe, expect, it } from 'vitest';
import type { ScrobbleEvent } from '../types';
import { applyUnitRule, validUnitRule, type UnitRule } from './unit-rules';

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
