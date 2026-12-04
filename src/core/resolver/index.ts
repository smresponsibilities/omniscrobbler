import { applicationLedger, usesLedger } from '../ledger/runtime';
import { get, update } from '../storage';
import { capHistory } from '../history';
import { isCancelledEvent, withQueueState } from '../queue';
import { hasDataConsent } from '../data-consent';
import { cleanTitle } from './clean';
import { bestScore } from './score';
import { effectiveRules } from '../rules-editor';
import { rankCandidate } from './llm';
import { decisionKey, isNotMedia, normalizedTitle, readCache, writeCache } from './cache';
import type { Backend, ResolvedMedia, ScrobbleEvent } from '../../types';

export const CONFIDENCE_BAR = 0.85;

export type Ranker = (
  query: string,
  candidates: readonly ResolvedMedia[],
) => Promise<ResolvedMedia | undefined>;

export interface ResolveResult {
  resolved?: ResolvedMedia;
  needsConfirmation: boolean;
  notMedia?: boolean;
}

export function hasUsableId(backend: Backend, media: ResolvedMedia): boolean {
  if (backend.needsResolution === false) return true;
  const ids = media.ids;
  const usable = (value: unknown) =>
    (typeof value === 'number' && Number.isFinite(value) && value > 0) ||
    (typeof value === 'string' && value.trim().length > 0);
  switch (backend.id) {
    case 'trakt':
      return media.kind === 'show'
        ? usable(ids.tvdb) || usable(ids.trakt)
        : usable(ids.imdb) || usable(ids.tmdb) || usable(ids.trakt);
    case 'simkl':
      return [
        ids.simkl,
        ids.imdb,
        ids.tmdb,
        ids.tvdb,
        ...(media.kind === 'anime' ? [ids.mal, ids.anilist] : []),
      ].some(usable);
    case 'anilist':
      return typeof ids.anilist === 'number' && usable(ids.anilist);
    case 'mal':
      return typeof ids.mal === 'number' && usable(ids.mal);
    case 'kitsu':
      return usable(ids.kitsu);
    case 'neodb':
      return usable(ids.neodb);
    case 'hardcover':
      return usable(ids.hardcover);
    default:
      return Object.values(ids).some(usable);
  }
}

function agree(a: ResolvedMedia, b: ResolvedMedia): boolean {
  if (a.kind !== b.kind || (a.year != null && b.year != null && a.year !== b.year)) return false;
  const normalize = (title: string) =>
    title
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();
  const titles = new Set([a.title, ...(a.synonyms ?? [])].map(normalize));
  if (![b.title, ...(b.synonyms ?? [])].some((title) => titles.has(normalize(title)))) {
    return false;
  }
  return Object.entries(b.ids).every(([key, value]) => {
    const existing = a.ids[key as keyof ResolvedMedia['ids']];
    return existing === undefined || value === undefined || String(existing) === String(value);
  });
}

export async function resolveEvent(
  event: ScrobbleEvent,
  deps: { candidates: readonly Backend[]; rank?: Ranker; requirePending?: boolean },
): Promise<ResolveResult> {
  const state = event.state;
  if (await isNotMedia(state)) return { needsConfirmation: false, notMedia: true };
  const scoped = (await get(decisionKey('alias', state))) as ResolvedMedia | undefined;
  const legacy = (await get(`alias:${normalizedTitle(state.rawTitle)}`)) as
    ResolvedMedia | undefined;
  const alias = scoped ?? legacy;
  const userChoice = alias?.kind === state.kind ? alias : undefined;
  const cached = userChoice ? undefined : await readCache(state);
  let resolved = userChoice ?? cached;
  const ledger = usesLedger() ? await applicationLedger() : undefined;
  const initial = ledger
    ? await ledger.getEvent(event.id)
    : ((await get('history')) ?? []).find((row) => row.id === event.id);
  const connected: Backend[] = [];
  for (const backend of deps.candidates) {
    if (!backend.supports.includes(state.kind) || backend.needsResolution === false) continue;
    if (await backend.isConnected().catch(() => false)) connected.push(backend);
  }
  if (
    !connected.length ||
    connected.every((backend) => resolved && hasUsableId(backend, resolved))
  ) {
    return { resolved, needsConfirmation: false };
  }

  const query = cleanTitle(state.rawTitle, await effectiveRules(), state.kind);
  const results: ResolvedMedia[] = [];
  let searched = false;
  for (const backend of connected) {
    if (resolved && hasUsableId(backend, resolved)) continue;
    if (!(await hasDataConsent('tracker'))) continue;
    let rows: ResolvedMedia[];
    try {
      rows = await backend.search(resolved?.title ?? query, state.kind);
      searched = true;
    } catch {
      continue;
    }
    const ranked = rows
      .filter((media) => media.kind === state.kind)
      .map((media) => ({
        media,
        score: bestScore(resolved?.title ?? query, media, {
          year: state.year ?? resolved?.year,
        }).score,
      }))
      .sort((a, b) => b.score - a.score);
    results.push(...ranked.map(({ media }) => media));
    const match = ranked.find(
      ({ media, score }) => score >= CONFIDENCE_BAR && (!resolved || agree(resolved, media)),
    );
    if (!match) continue;
    if (!resolved) {
      resolved = { ...match.media, confidence: match.score };
    } else {
      resolved = {
        ...resolved,
        year: resolved.year ?? match.media.year,
        ids: { ...match.media.ids, ...resolved.ids },
        synonyms: [...new Set([...(resolved.synonyms ?? []), ...(match.media.synonyms ?? [])])],
      };
    }
  }
  if (resolved) {
    if (!userChoice) await writeCache(state, resolved);
    return { resolved, needsConfirmation: false };
  }
  if (!searched) return { needsConfirmation: false };
  const suggestion = await (deps.rank ?? rankCandidate)(query, results);
  let marked = false;
  if (ledger) {
    marked = await ledger.mutate(event.id, (prior) => {
      const existing = prior.event;
      if (
        !existing ||
        isCancelledEvent(existing) ||
        prior.jobs.length ||
        (deps.requirePending && !existing.resolutionPending) ||
        !['pending', 'needs-confirmation'].includes(existing.status)
      )
        return null;
      return {
        ...prior,
        event: {
          ...existing,
          status: 'needs-confirmation',
          resolutionPending: false,
          ...(suggestion ? { resolved: suggestion } : {}),
        },
      };
    });
    return { needsConfirmation: marked };
  }
  await withQueueState(async () => {
    await update('history', (history) => {
      const current = history ?? [];
      const existing = current.find((row) => row.id === event.id);
      if (!existing && (initial || deps.requirePending)) return current;
      if (deps.requirePending && !existing?.resolutionPending) return current;
      if (
        existing &&
        (isCancelledEvent(existing) ||
          (existing.status !== 'pending' &&
            existing.status !== 'needs-confirmation' &&
            (deps.requirePending || existing.status !== 'queued')))
      )
        return current;
      const row: ScrobbleEvent = {
        ...(existing ?? event),
        status: 'needs-confirmation',
        resolutionPending: false,
        ...(suggestion ? { resolved: suggestion } : {}),
      };
      marked = true;
      return existing
        ? current.map((entry) => (entry.id === row.id ? row : entry))
        : capHistory([...current, row]);
    });
  });
  return { needsConfirmation: marked };
}
