import { applicationLedger, applicationLedgerDatabase, usesLedger } from '../ledger/runtime';
import { get, update } from '../storage';
import { sourceMediaKey } from '../media-identity';
import { capHistory } from '../history';
import { isCancelledEvent, withQueueState } from '../queue';
import { hasDataConsent } from '../data-consent';
import { cleanTitle } from './clean';
import { bestScore } from './score';
import { effectiveRuleSnapshot } from '../rules-editor';
import { rankCandidate } from './llm';
import { createResolver, identityKey, lookupFor } from './fuzzy-engine';
import { decisionKey, isNotMedia, normalizedTitle, readCache, writeCache } from './cache';
import type { Backend, NowPlayingAuthorization, ResolvedMedia, ScrobbleEvent } from '../../types';

export const CONFIDENCE_BAR = 0.85;

export type Ranker = (
  query: string,
  candidates: readonly ResolvedMedia[],
) => Promise<ResolvedMedia | undefined>;

export interface ResolveResult {
  resolved?: ResolvedMedia;
  needsConfirmation: boolean;
  notMedia?: boolean;
  ambiguous?: boolean;
  authorizationChanged?: boolean;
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
  deps: {
    candidates: readonly Backend[];
    rank?: Ranker;
    requirePending?: boolean;
    /** Fence an automatic occurrence against current policy, source access, and review state. */
    allowLookup?: (destinations: readonly Backend[]) => Promise<boolean>;
    lookupAuthorization?: (destination: Backend) => NowPlayingAuthorization;
  },
): Promise<ResolveResult> {
  const state = event.state;
  if (await isNotMedia(state)) return { needsConfirmation: false, notMedia: true };
  const scoped = (await get(decisionKey('alias', state))) as ResolvedMedia | undefined;
  const legacy = (await get(`alias:${normalizedTitle(state.rawTitle)}`)) as
    ResolvedMedia | undefined;
  const alias = scoped ?? (sourceMediaKey(state) ? undefined : legacy);
  const userChoice =
    alias?.kind === state.kind &&
    (state.year === undefined || alias.year === undefined || alias.year === state.year)
      ? alias
      : undefined;
  const ledger = usesLedger() ? await applicationLedger() : undefined;
  const graph = ledger
    ? createResolver({
        database: await applicationLedgerDatabase(),
        now: Date.now,
        capacity: 1000,
        search: async () => [],
        diagnostic: () => {},
      })
    : undefined;
  const { rules, revision } = await effectiveRuleSnapshot();
  const query = cleanTitle(state.rawTitle, rules, state.kind);
  const local = await graph?.resolve(lookupFor(state, query));
  const ambiguous = !userChoice && local?.status === 'ambiguous';
  if (local?.status === 'hit' && (local.source === 'pin' || !sourceMediaKey(state))) {
    return {
      resolved: local.source === 'pin' ? local.media : (userChoice ?? local.media),
      needsConfirmation: false,
    };
  }
  const cached = userChoice || ambiguous ? undefined : await readCache(state, Date.now(), revision);
  let resolved = userChoice ?? cached;
  const initial = ledger
    ? await ledger.getEvent(event.id)
    : ((await get('history')) ?? []).find((row) => row.id === event.id);
  const connected: Backend[] = [];
  for (const backend of ambiguous ? [] : deps.candidates) {
    if (!backend.supports.includes(state.kind) || backend.needsResolution === false) continue;
    if (await backend.isConnected().catch(() => false)) connected.push(backend);
  }
  if (
    !ambiguous &&
    (!connected.length || connected.every((backend) => resolved && hasUsableId(backend, resolved)))
  ) {
    return { resolved, needsConfirmation: false };
  }

  const results: ResolvedMedia[] = [];
  const attempted = new Set<Backend>();
  const revoked = { needsConfirmation: false, authorizationChanged: true };
  async function lookupAllowed(next?: Backend): Promise<boolean> {
    if (!deps.allowLookup) return true;
    const scope = next ? [...new Set([...attempted, next])] : [...attempted];
    // No remote result or next destination can use a now-disallowed prior lookup.
    return (
      (!scope.length || (await hasDataConsent('tracker'))) &&
      (await deps.allowLookup(scope).catch(() => false))
    );
  }
  let searched = false;
  let searchAmbiguous = false;
  for (const backend of connected) {
    if (resolved && hasUsableId(backend, resolved)) continue;
    if (deps.allowLookup) {
      if (!(await lookupAllowed(backend))) return revoked;
      attempted.add(backend);
    } else if (!(await hasDataConsent('tracker'))) {
      continue;
    }
    let rows: ResolvedMedia[] | undefined;
    try {
      const authorization = deps.lookupAuthorization?.(backend);
      rows = authorization
        ? await backend.search(resolved?.title ?? query, state.kind, authorization)
        : await backend.search(resolved?.title ?? query, state.kind);
    } catch {
      // Even a failed lookup may overlap a privacy or authorization change.
    }
    // An in-flight request cannot be recalled; do not follow up or use its result after revocation.
    if (deps.allowLookup && !(await lookupAllowed())) return revoked;
    if (!rows) continue;
    searched = true;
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
    if (
      !resolved &&
      ranked.some(
        (other) =>
          other !== match &&
          other.score >= CONFIDENCE_BAR &&
          match.score - other.score < 0.08 &&
          !agree(match.media, other.media),
      )
    ) {
      searchAmbiguous = true;
      continue;
    }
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
  if (resolved && !searchAmbiguous) {
    if (deps.allowLookup && attempted.size && !(await lookupAllowed())) return revoked;
    if (!userChoice) {
      await writeCache(state, resolved, Date.now(), revision);
      if (graph && Object.keys(resolved.ids).length) {
        await graph.remember({ key: identityKey(resolved), media: resolved });
      }
    }
    return { resolved, needsConfirmation: false };
  }
  if (!searched && !ambiguous) return { needsConfirmation: false };
  if (deps.allowLookup && !(await lookupAllowed())) return revoked;
  const suggestion =
    ambiguous || searchAmbiguous ? undefined : await (deps.rank ?? rankCandidate)(query, results);
  if (deps.allowLookup && !(await lookupAllowed())) return revoked;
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
          ...(ambiguous ? { lastError: 'ambiguous-id', resolved: undefined } : {}),
          ...(suggestion ? { resolved: suggestion } : {}),
        },
      };
    });
    return { needsConfirmation: marked, ...(ambiguous ? { ambiguous: true } : {}) };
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
