import { get, set, update } from '../storage';
import { capHistory } from '../history';
import { cleanTitle } from './clean';
import { bestScore } from './score';
import { effectiveRules } from '../rules-editor';
import { rankCandidate } from './llm';
import type { Backend, ResolvedMedia, ScrobbleEvent } from '../../types';

/** Below this the event is held for one-tap confirmation instead of delivered (section 7). */
export const CONFIDENCE_BAR = 0.85;

function normalize(raw: string): string {
  return raw.toLowerCase().trim();
}

/**
 * The optional tie-breaker (CS-043). Injected so the pipeline can be tested without an endpoint;
 * production uses `rankCandidate`, which makes no request unless the user configured one.
 */
export type Ranker = (
  query: string,
  candidates: readonly ResolvedMedia[],
) => Promise<ResolvedMedia | undefined>;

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
  deps: { candidates: readonly Backend[]; rank?: Ranker },
): Promise<ResolveResult> {
  const cacheKey = `resolve:${event.state.connectorId}:${normalize(event.state.rawTitle)}`;
  // Built at runtime, so no storage key pattern can type it. This module is the only writer of
  // `resolve:` keys and it only ever writes a ResolvedMedia there.
  const cached = (await get(cacheKey)) as ResolvedMedia | undefined;
  if (cached) return { resolved: cached, needsConfirmation: false };

  // A title the user once discarded as "not media" never searches and never asks again.
  if (await get(`not-media:${normalize(event.state.rawTitle)}`)) {
    return { needsConfirmation: false, notMedia: true };
  }

  const alias = (await get(`alias:${normalize(event.state.rawTitle)}`)) as
    ResolvedMedia | undefined;
  if (alias) {
    await set(cacheKey, alias);
    return { resolved: alias, needsConfirmation: false };
  }

  const query = cleanTitle(event.state.rawTitle, await effectiveRules());
  // A delivery-only backend (the webhook) cannot name titles, so it is never the searcher:
  // there is nothing to ask the user when it is the only one connected.
  let searcher: Backend | undefined;
  for (const candidate of deps.candidates) {
    if (!candidate.supports.includes(event.state.kind)) continue;
    if (candidate.needsResolution === false) continue;
    if (!(await candidate.isConnected().catch(() => false))) continue;
    searcher = candidate;
    break; // first connected supporting backend wins — fixed priority, not a setting
  }
  if (!searcher) return { needsConfirmation: false };

  let results: ResolvedMedia[];
  try {
    results = await searcher.search(query, event.state.kind);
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
    // Nothing scored high enough. The optional model may pick among these candidates; its answer
    // is capped below the bar, so it arrives as a suggestion in the confirmation UI rather than as
    // a delivery (section 7). With the feature off this makes no request at all.
    const rank = deps.rank ?? rankCandidate;
    const suggestion = await rank(query, results);
    await markNeedsConfirmation(event, suggestion);
    return { needsConfirmation: true };
  }

  const resolved: ResolvedMedia = { ...best.media, confidence: best.score };
  await set(cacheKey, resolved);
  return { resolved, needsConfirmation: false };
}

async function markNeedsConfirmation(
  event: ScrobbleEvent,
  suggestion?: ResolvedMedia,
): Promise<void> {
  await update('history', (history) => {
    const current = history ?? [];
    // Idempotent: a retried low-confidence event must not pile up confirmation records.
    const index = current.findIndex((entry) => entry.id === event.id);
    const entry: ScrobbleEvent = {
      ...event,
      status: 'needs-confirmation',
      // `resolved` here is a suggestion shown in the picker, never a decision: the event only
      // leaves the confirmation queue when the user taps one (CS-025).
      ...(suggestion ? { resolved: suggestion } : {}),
    };
    if (index === -1) return capHistory([...current, entry]);
    const next = [...current];
    next[index] = entry;
    return next;
  });
}
