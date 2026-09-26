// Fixture-based tests for the Disney+ connector (CS-046).
import { describe, expect, it } from 'vitest';
import { disneyPlus } from './disney-plus';

describe('disney-plus connector', () => {
  it('declares itself with id "disney-plus" and kind "movie"', () => {
    expect(disneyPlus.id).toBe('disney-plus');
    expect(disneyPlus.kind).toBe('movie');
  });

  it('has a read function', () => {
    expect(typeof disneyPlus.read).toBe('function');
  });

  it('has the correct match patterns', () => {
    expect(disneyPlus.matches).toEqual(['*://*.disneyplus.com/*']);
  });
});
