import { get, set, update } from '../storage';
import { cleanTitle } from './clean';
import { bestScore } from './score';
import { effectiveRules } from '../rules-editor';
import type { Backend, ResolvedMedia, ScrobbleEvent } from '../../types';

/** Below this the event is held for one-tap confirmation instead of delivered (section 7). */
export const CONFIDENCE_BAR = 0.85;

function normalize(raw: string): string {
  return raw.toLowerCase().trim();
}

export interface ResolveResult {
  resolved?: ResolvedMedia;
  /** true when the event was stored as needs-confirmation instead */
  needsConfirmation: boolean;
  /** true when the user previously discarded this raw title as "not media" */
  notMedia?: boolean;
}

/**
 * The section-7 pipeline, first hit wins:
 * cache → user alias → cleanup → search (first connected supporting backend) → score → decide.
 * `candidates` is the backend list in registry order; production passes connectedBackends().
 * A low-confidence title is marked needs-confirmation in history exactly once and never sent.
 */
export async function resolveEvent(
  event: ScrobbleEvent,
  deps: { candidates: readonly Backend[] },
): Promise<ResolveResult> {
  const cacheKey = `resolve:${event.state.connectorId}:${normalize(event.state.rawTitle)}`;
  const cached = await get(cacheKey);
  if (cached) return { resolved: cached, needsConfirmation: false };

  // A title the user once discarded as "not media" never searches and never asks again.
  if (await get(`not-media:${normalize(event.state.rawTitle)}`)) {
    return { needsConfirmation: false, notMedia: true };
  }

  const alias = await get(`alias:${normalize(event.state.rawTitle)}`);
  if (alias) {
    await set(cacheKey, alias);
    return { resolved: alias, needsConfirmation: false };
  }

  const query = cleanTitle(event.state.rawTitle, await effectiveRules());
  const searchers: Array<{ backend: Backend; results: () => Promise<ResolvedMedia[]> }> = [];
  for (const candidate of deps.candidates) {
    if (!candidate.supports.includes(event.state.kind)) continue;
    if (!(await candidate.isConnected().catch(() => false))) continue;
    searchers.push({
      backend: candidate,
      results: () => candidate.search(query, event.state.kind),
    });
    break; // first connected supporting backend wins — fixed priority, not a setting
  }
  if (searchers.length === 0) return { needsConfirmation: false };

  let results: ResolvedMedia[];
  try {
    results = await searchers[0].results();
  } catch {
    // Search failure is retryable next drain; nothing is cached from a failed round.
    return { needsConfirmation: false };
  }

  let best: { media: ResolvedMedia; score: number } | undefined;
  for (const media of results) {
    const { score } = bestScore(query, media, {
      year: event.state.year,
      episodes: event.state.episode ?? event.state.chapter,
    });
    if (!best || score > best.score) best = { media, score };
  }

  if (!best || best.score < CONFIDENCE_BAR) {
    await markNeedsConfirmation(event);
    return { needsConfirmation: true };
  }

  const resolved: ResolvedMedia = { ...best.media, confidence: best.score };
  await set(cacheKey, resolved);
  return { resolved, needsConfirmation: false };
}

async function markNeedsConfirmation(event: ScrobbleEvent): Promise<void> {
  await update('history', (history) => {
    const current = history ?? [];
    // Idempotent: a retried low-confidence event must not pile up confirmation records.
    const index = current.findIndex((entry) => entry.id === event.id);
    const entry: ScrobbleEvent = { ...event, status: 'needs-confirmation' };
    if (index === -1) return [...current, entry];
    const next = [...current];
    next[index] = entry;
    return next;
  });
}
