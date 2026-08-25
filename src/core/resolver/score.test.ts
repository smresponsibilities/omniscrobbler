import { describe, expect, it } from 'vitest';
import { bestScore, bigrams, dice } from './score';

describe('dice', () => {
  it('is 1 for identical strings and 0 for disjoint ones', () => {
    expect(dice('Frieren', 'Frieren')).toBe(1);
    expect(dice('abc', 'xyz')).toBe(0);
  });

  it('scores known-good pairs above the confidence bar', () => {
    // Same title, punctuation/case noise only.
    expect(dice('Sousou no Frieren', 'sousou-no-frieren!')).toBeGreaterThan(0.85);
    expect(dice('One Piece', 'ONE PIECE')).toBeGreaterThan(0.85);
  });

  it('scores known-bad pairs below it', () => {
    expect(dice('Frieren', 'Fire Force')).toBeLessThan(0.85);
    expect(dice('Solo Leveling', 'Level E')).toBeLessThan(0.85);
  });
});

describe('bigrams', () => {
  it('pads single-character strings so they are comparable', () => {
    expect(bigrams('a')).toEqual(['_a', 'a_']);
  });

  it('ignores whitespace-only tokens in the middle of titles', () => {
    expect(bigrams('a  b')).toEqual(bigrams('a b'));
  });
});

describe('bestScore', () => {
  const candidate = {
    title: 'Sousou no Frieren',
    synonyms: ["Frieren: Beyond Journey's End", '葬送のフリーレン'],
    year: 2023,
    episodes: 28,
  };

  it('matches through a synonym romanization', () => {
    const { score, matchedAgainst } = bestScore('Frieren: Beyond Journeys End', candidate);
    expect(score).toBeGreaterThan(0.85);
    expect(matchedAgainst).toBe(candidate.synonyms[0]);
  });

  it('matches the main title directly', () => {
    const { score } = bestScore('Sousou no Frieren!', candidate);
    expect(score).toBeGreaterThan(0.85);
  });

  it('same title but different year is penalized below the bar', () => {
    const { score } = bestScore('Sousou no Frieren', candidate, { year: 1999 });
    expect(score).toBeLessThan(0.85);
  });

  it('matching year adds a bonus without breaking the ceiling at 1', () => {
    // Near-match query so the base score isn't already saturated at 1.
    const direct = bestScore('Sousou no Frien', candidate);
    const withYear = bestScore('Sousou no Frien', candidate, { year: 2023 });
    expect(withYear.score).toBeGreaterThan(direct.score);
    expect(withYear.score).toBeLessThanOrEqual(1);
  });

  it('episode-count agreement also earns the bonus', () => {
    const base = bestScore('Sousou no Frien', candidate);
    const withCount = bestScore('Sousou no Frien', candidate, { episodes: 28 });
    expect(withCount.score).toBeGreaterThan(base.score);
  });

  it('never exceeds 1 even with every bonus', () => {
    const { score } = bestScore('Sousou no Frieren', candidate, { year: 2023, episodes: 28 });
    expect(score).toBeLessThanOrEqual(1);
  });

  it('returns 0 against an empty candidate', () => {
    expect(bestScore('', { title: '', synonyms: [] }).score).toBe(0);
  });
});
