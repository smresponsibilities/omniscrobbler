import { describe, expect, it } from 'vitest';
import { digestMode, previousPeriod } from './digest';

describe('local periodic digest', () => {
  it('is disabled by default and rejects malformed modes', () => {
    expect(digestMode(undefined)).toBe('off');
    expect(digestMode('daily')).toBe('off');
    expect(digestMode('weekly')).toBe('weekly');
  });

  it('selects the previous complete UTC Monday-to-Sunday week', () => {
    const period = previousPeriod('weekly', Date.UTC(2026, 11, 9, 15));
    expect(period.since).toBe(Date.UTC(2026, 10, 30));
    expect(period.until).toBe(Date.UTC(2026, 11, 7) - 1);
    expect(period.key).toBe('weekly:2026-12-07');
    expect(previousPeriod('weekly', Date.UTC(2026, 11, 13)).key).toBe(period.key);
  });

  it('handles calendar month and year transitions', () => {
    const period = previousPeriod('monthly', Date.UTC(2027, 0, 1));
    expect(period.since).toBe(Date.UTC(2026, 11, 1));
    expect(period.until).toBe(Date.UTC(2027, 0, 1) - 1);
  });
});
