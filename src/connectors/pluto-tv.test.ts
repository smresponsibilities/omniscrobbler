// Fixture-based tests for the Pluto TV connector (CS-046).
import { describe, expect, it } from 'vitest';
import { plutoTV } from './pluto-tv';

describe('pluto-tv connector', () => {
  it('declares itself with id "pluto-tv" and kind "movie"', () => {
    expect(plutoTV.id).toBe('pluto-tv');
    expect(plutoTV.kind).toBe('movie');
  });

  it('has a read function', () => {
    expect(typeof plutoTV.read).toBe('function');
  });

  it('has the correct match patterns', () => {
    expect(plutoTV.matches).toEqual(['*://*.pluto.tv/*']);
  });
});
