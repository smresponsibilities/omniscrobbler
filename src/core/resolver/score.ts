/**
 * Dice coefficient over character bigrams; roughly twenty lines, no string-similarity
 * dependency. Used to rank search candidates against a cleaned query (CS-023).
 */

/** Normalize: lowercase, drop everything that isn't a letter or digit, squeeze spaces. */
function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function bigrams(text: string): string[] {
  const normalized = normalize(text);
  if (normalized.length === 0) return [];
  if (normalized.length === 1) return [`_${normalized}`, `${normalized}_`];
  const grams: string[] = [];
  for (let i = 0; i < normalized.length - 1; i++) {
    const pair = normalized.slice(i, i + 2);
    // Whitespace pairs carry no signal across token boundaries.
    if (pair !== '  ') grams.push(pair);
  }
  return grams;
}

/** Dice coefficient: twice the shared bigrams over the total bigram count, 0..1. */
export function dice(a: string, b: string): number {
  const aGrams = bigrams(a);
  const bGrams = bigrams(b);
  if (aGrams.length === 0 || bGrams.length === 0) return 0;
  const bCounts = new Map<string, number>();
  for (const gram of bGrams) bCounts.set(gram, (bCounts.get(gram) ?? 0) + 1);
  let shared = 0;
  for (const gram of aGrams) {
    const count = bCounts.get(gram) ?? 0;
    if (count > 0) {
      shared += 1;
      bCounts.set(gram, count - 1);
    }
  }
  return (2 * shared) / (aGrams.length + bGrams.length);
}

const BONUS = 0.05;
/** Mismatched metadata is stronger evidence against than matching metadata is for. */
const PENALTY = 0.2;

interface Candidate {
  title: string;
  synonyms?: readonly string[];
  year?: number | null;
  episodes?: number | null;
  chapters?: number | null;
}

/**
 * Score a query against one candidate's title plus every synonym/romanization; the best
 * text match wins. A matching year or episode/chapter count adds a small bonus, capped at
 * 1; a same-title-different-year hit stays below the confidence bar.
 * `matchedAgainst` records which of the candidate's strings produced the best score.
 */
export function bestScore(
  query: string,
  candidate: Candidate,
  metadata?: { year?: number; episodes?: number },
): { score: number; matchedAgainst?: string } {
  const texts = [candidate.title, ...(candidate.synonyms ?? [])];
  let textScore = 0;
  let matchedAgainst: string | undefined;
  for (const text of texts) {
    const d = dice(query, text);
    if (d > textScore) {
      textScore = d;
      matchedAgainst = text;
    }
  }
  const yearKnown = metadata?.year !== undefined && candidate.year != null;
  const yearMatches = yearKnown && metadata!.year === candidate.year;
  const countKnown =
    metadata?.episodes !== undefined && (candidate.episodes != null || candidate.chapters != null);
  const countMatches =
    countKnown &&
    (metadata!.episodes === candidate.episodes || metadata!.episodes === candidate.chapters);
  const adjustment =
    yearKnown && !yearMatches
      ? -PENALTY
      : countKnown && !countMatches
        ? -PENALTY
        : yearMatches || countMatches
          ? BONUS
          : 0;
  return {
    score: Math.max(0, Math.min(1, textScore + adjustment)),
    matchedAgainst,
  };
}
