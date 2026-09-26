// Fixture-based tests for the Tubi connector (CS-046).
import { describe, expect, it } from 'vitest';
import { tubi } from './tubi';

describe('tubi connector', () => {
  it('declares itself with id "tubi" and kind "movie"', () => {
    expect(tubi.id).toBe('tubi');
    expect(tubi.kind).toBe('movie');
  });

  it('has a read function', () => {
    expect(typeof tubi.read).toBe('function');
  });

  it('has the correct match patterns', () => {
    expect(tubi.matches).toEqual(['*://*.tubitv.com/*']);
  });
});
