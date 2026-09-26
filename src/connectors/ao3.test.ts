import { describe, expect, it } from 'vitest';
import { ao3 } from './ao3';

describe('ao3 connector', () => {
  it('has the expected connector id and kind', () => {
    expect(ao3.id).toBe('ao3');
    expect(ao3.kind).toBe('novel');
  });

  it('matches archiveofourown.org patterns', () => {
    expect(ao3.matches.some((m) => m.includes('archiveofourown'))).toBe(true);
  });
});
