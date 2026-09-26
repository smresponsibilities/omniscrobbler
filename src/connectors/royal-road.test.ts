import { describe, expect, it } from 'vitest';
import { royalRoad } from './royal-road';

describe('royalRoad connector', () => {
  it('has the expected connector id and kind', () => {
    expect(royalRoad.id).toBe('royal-road');
    expect(royalRoad.kind).toBe('novel');
  });

  it('matches expected domains', () => {
    expect(royalRoad.matches.length).toBeGreaterThan(0);
  });
});
