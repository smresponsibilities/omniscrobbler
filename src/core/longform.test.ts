import { describe, expect, it } from 'vitest';
import { longformStep, routeLongform } from './longform';
import { customRules, matchingCustomRule } from './custom-video';
import type { MediaState } from '../types';

const base: MediaState = { connectorId: 'custom-podcast', kind: 'movie', url: 'https://example.com/episode/1', rawTitle: 'Episode', duration: 100, position: 0, progress: 0, paused: false, capturedAt: 1000 };
describe('local long-form evidence', () => {
  it('rejects seeks and concurrent owners, and qualifies only 90% observed intervals', () => {
    let row = longformStep(undefined, base, 'one')!;
    row = longformStep(row, { ...base, position: 90, capturedAt: 11000 }, 'one')!;
    expect(row.intervals).toEqual([]);
    expect(row.qualified).toBe(false);
    expect(longformStep(row, { ...base, position: 100, capturedAt: 12000 }, 'two')).toBe(row);
    row = longformStep(undefined, base, 'one')!;
    for (let i = 1; i <= 9; i++) row = longformStep(row, { ...base, position: i * 10, capturedAt: 1000 + i * 10000 }, 'one')!;
    expect(row.qualified).toBe(true);
  });
  it('requires foreground dwell and article progress, not a scroll jump', () => {
    const article = { ...base, connectorId: 'custom-article', duration: undefined, position: undefined, progress: 1 };
    let row = longformStep(undefined, article, 'one')!;
    expect(row.qualified).toBe(false);
    for (let i = 1; i <= 6; i++) row = longformStep(row, { ...article, capturedAt: 1000 + i * 10000 }, 'one')!;
    expect(row.qualified).toBe(true);
    expect(row.dwellMs).toBe(60000);
  });
  it('requires exact query-free source pages and consumes reserved IDs without permission', async () => {
    const rule = { origin: 'https://example.com', path: '/episode/1', titleSelector: 'h1', playerSelector: 'audio', kind: 'podcast' as const };
    expect(customRules([rule])).toEqual([rule]);
    expect(matchingCustomRule(base.url + '/other',[rule])).toBeUndefined();
    expect(matchingCustomRule(base.url + '?token=secret',[rule])).toBeUndefined();
    expect(await routeLongform(base)).toBe(true);
    expect(await routeLongform(base,'one',async () => false)).toBe(true);
  });
});
