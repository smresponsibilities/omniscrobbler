import { describe, expect, it } from 'vitest';
import type { MediaKind } from '../types';
import { coverPalette, thumbGradient } from './cover-tint';

const KINDS: MediaKind[] = ['movie', 'show', 'anime', 'manga', 'novel'];

const TOKENS = [
  'spot',
  'glowA',
  'glowB',
  'cardTop',
  'cardBot',
  'pillBg',
  'pillInk',
  'posterGradient',
] as const;

describe('coverPalette', () => {
  it('returns deterministic palette tokens for every media kind', () => {
    for (const kind of KINDS) {
      const first = coverPalette(kind, 'Something');
      const second = coverPalette(kind, 'Something');
      expect(first).toEqual(second);
      for (const token of TOKENS) {
        expect(typeof first[token]).toBe('string');
        expect(first[token].length).toBeGreaterThan(0);
      }
      expect(first.posterGradient).toMatch(/^linear-gradient\(/);
    }
  });

  it('varies the palette with the title and with the kind', () => {
    const movieTitle = coverPalette('movie', 'Interstellar');
    const otherMovie = coverPalette('movie', 'Dune');
    const mangaTitle = coverPalette('manga', 'Interstellar');
    expect(otherMovie).not.toEqual(movieTitle);
    expect(mangaTitle).not.toEqual(movieTitle);
  });

  it('falls back to a valid palette for empty or whitespace titles without throwing', () => {
    const fromEmpty = coverPalette('show', '');
    const fromWhitespace = coverPalette('anime', '   ');
    expect(fromEmpty.posterGradient).toMatch(/^linear-gradient\(/);
    expect(fromWhitespace.cardTop.length).toBeGreaterThan(0);
  });

  it('never embeds external URLs in gradient tokens', () => {
    for (const kind of KINDS) {
      const palette = coverPalette(kind, 'No URL please');
      expect(palette.posterGradient).not.toMatch(/url\(/);
      expect(thumbGradient(kind, 'No URL please')).not.toMatch(/url\(/);
    }
  });
});

describe('thumbGradient', () => {
  it('is a css linear-gradient that differs across titles', () => {
    const first = thumbGradient('show', 'Attack on Titan');
    const second = thumbGradient('show', 'Demon Slayer');
    expect(first).toMatch(/^linear-gradient\(/);
    expect(second).toMatch(/^linear-gradient\(/);
    expect(first).not.toBe(second);
  });

  it('is stable for the same title', () => {
    expect(thumbGradient('manga', 'Solo Leveling')).toBe(thumbGradient('manga', 'Solo Leveling'));
  });
});
