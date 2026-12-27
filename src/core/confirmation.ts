import { previewEpisodeReview } from './unit-review';
import { requiresUnitReview } from './unit-rules';
import { isLocalOnlyOccurrence } from './media-identity';
import { applicationLedger, applicationLedgerDatabase, usesLedger } from './ledger/runtime';
import { connectedBackends, registry } from '../backends';
import { siteCandidates } from './site-policy';
import { hasUsableId } from './resolver';
import { enqueue, withQueueState } from './queue';
import { get, set, update, withStorageLock } from './storage';
import { decisionKey, invalidateResolution, MATCH_DECISIONS_LOCK } from './resolver/cache';
import { createResolver, identityKey, lookupFor } from './resolver/fuzzy-engine';
import { cleanTitle } from './resolver/clean';
import { effectiveRules } from './rules-editor';
import type { ResolvedMedia, ScrobbleEvent } from '../types';

async function rememberPin(event: ScrobbleEvent, alias: ResolvedMedia): Promise<void> {
  if (!usesLedger() || !Object.keys(alias.ids).length) return;
  const graph = createResolver({
    database: await applicationLedgerDatabase(),
    now: Date.now,
    capacity: 1000,
    search: async () => [],
    diagnostic: () => {},
  });
  const title = cleanTitle(event.state.rawTitle, await effectiveRules(), event.state.kind);
  await graph.pin({
    decisionKey: decisionKey('alias', event.state),
    lookup: lookupFor(event.state, title),
    candidate: { key: identityKey(alias), media: alias },
  });
}

function rememberMatch(event: ScrobbleEvent, alias: ResolvedMedia): Promise<void> {
  return withStorageLock(MATCH_DECISIONS_LOCK, async () => {
    await set(decisionKey('alias', event.state), alias);
    await rememberPin(event, alias);
    await invalidateResolution(event.state);
  });
}

function rememberNotMedia(event: ScrobbleEvent): Promise<void> {
  return withStorageLock(MATCH_DECISIONS_LOCK, async () => {
    await set(decisionKey('not-media', event.state), true);
    await invalidateResolution(event.state);
  });
}

export async function localAmbiguousChoices(event: ScrobbleEvent): Promise<ResolvedMedia[]> {
  if (!usesLedger() || event.lastError !== 'ambiguous-id') return [];
  const graph = createResolver({
    database: await applicationLedgerDatabase(),
    now: Date.now,
    capacity: 1000,
    search: async () => [],
    diagnostic: () => {},
  });
  const title = cleanTitle(event.state.rawTitle, await effectiveRules(), event.state.kind);
  const candidates = await graph.localCandidates(lookupFor(event.state, title));
  return candidates.map((candidate) => candidate.media);
}

/** Pending = low-confidence events waiting for a one-tap decision in the popup (CS-025). */
export async function listPending(): Promise<ScrobbleEvent[]> {
  if (usesLedger()) return (await applicationLedger()).eventsByStatus('needs-confirmation', 100);
  const history = (await get('history')) ?? [];
  return history.filter((event) => event.status === 'needs-confirmation');
}

/**
 * One-tap confirm: remember the mapping forever, flip the event back to queued so it is
 * delivered like any other, and keep history consistent.
 */
export async function confirmChoice(
  event: ScrobbleEvent,
  choice: ResolvedMedia,
  remember = true,
  reviewedBasis?: string,
): Promise<void> {
  if (choice.kind !== event.state.kind) throw new Error('Media type does not match this record');
  if (usesLedger()) {
    const current = await (await applicationLedger()).getEvent(event.id);
    if (!current || isLocalOnlyOccurrence(current)) return;
    if (requiresUnitReview(current.lastError)) {
      const preview = await previewEpisodeReview(current.id, choice);
      if (!reviewedBasis || !preview?.ready || preview.basis !== reviewedBasis)
        throw new Error(
          'Episode review changed or delivery is blocked. Check the current preview.',
        );
      const selected = { ...choice, confidence: 1, source: 'user' as const };
      const requeued: ScrobbleEvent = {
        ...current,
        resolved: selected,
        status: 'queued',
        destinationIds: Object.keys(preview.accounts),
      };
      const result = await enqueue(requeued, undefined, true, true, false, {
        snapshot: preview.snapshot,
        canCommit: async (units, accounts) => {
          const fresh = await previewEpisodeReview(current.id, choice);
          return (
            fresh?.ready === true &&
            fresh.basis === reviewedBasis &&
            JSON.stringify(fresh.units) === JSON.stringify(units) &&
            JSON.stringify(fresh.accounts) === JSON.stringify(accounts)
          );
        },
      });
      if (result?.status !== 'queued')
        throw new Error(
          'Episode review changed or delivery is blocked. Check the current preview.',
        );
      return; // A numbering correction is explicit for just this occurrence. Never remember an alias.
    }
    if (reviewedBasis !== undefined)
      throw new Error('This occurrence no longer needs episode review.');
    // The decision applies to this occurrence only, not to future chapters of the title.
    if (current.releaseReview === 'review-match') remember = false;
  }
  const alias: ResolvedMedia = { ...choice, confidence: 1, source: 'user' };
  const destinations = usesLedger()
    ? (await connectedBackends(await siteCandidates(event, registry)))
        .filter(
          (backend) =>
            backend.supports.includes(event.state.kind) &&
            (backend.needsResolution === false || hasUsableId(backend, alias)),
        )
        .map((backend) => backend.id)
    : event.destinationIds;
  const requeued: ScrobbleEvent = {
    ...event,
    status: 'queued',
    resolved: alias,
    ...(destinations ? { destinationIds: destinations } : {}),
  };
  if (usesLedger() && !destinations?.length) {
    const saved = await (
      await applicationLedger()
    ).mutate(event.id, (prior) =>
      prior.event?.status === 'needs-confirmation' &&
      !requiresUnitReview(prior.event.lastError) &&
      !isLocalOnlyOccurrence(prior.event) &&
      !prior.jobs.length
        ? {
            ...prior,
            event: {
              ...prior.event,
              resolved: alias,
              status: 'pending',
              resolutionPending: false,
              lastError: undefined,
              destinationIds: undefined,
            },
          }
        : null,
    );
    if (saved && remember) {
      await rememberMatch(event, alias);
    }
    return;
  }
  const result = await enqueue(requeued, undefined, true, true, false, { rejectUnitReview: true });
  if (result?.status === 'queued' && remember) {
    await rememberMatch(event, alias);
  }
}

/**
 * "Not media": drop this pending event and remember the raw title so the same page never
 * asks again. The marker lives outside the alias map because it means "never resolve".
 */
export async function discardAsNotMedia(event: ScrobbleEvent): Promise<void> {
  if (usesLedger()) {
    const ledger = await applicationLedger();
    const deleted = await ledger.mutate(event.id, (prior) =>
      prior.event?.status === 'needs-confirmation' &&
      !prior.event.releaseReview &&
      !isLocalOnlyOccurrence(prior.event) &&
      !prior.jobs.length
        ? {
            ...prior,
            event: undefined,
            jobs: [],
            receipts: [],
            sessions: prior.sessions.map((row) => ({ ...row, scrobbled: true })),
          }
        : null,
    );
    if (deleted) {
      await rememberNotMedia(event);
    }
    return;
  }
  await withQueueState(async () => {
    const current = (await get('history'))?.find((entry) => entry.id === event.id);
    if (current?.status !== 'needs-confirmation') return;
    // A confirmation may already have persisted a queue row before projection failed.
    if (((await get('queue')) ?? []).some((row) => row.id === current.id)) return;
    await rememberNotMedia(current);
    await update('history', (history) => (history ?? []).filter((entry) => entry.id !== event.id));
  });
}

export interface PositionCorrection {
  season?: number;
  episode?: number;
  chapter?: number;
}

export function correctionAliasKey(rawTitle: string): string {
  return `alias:correction:${rawTitle.toLowerCase().trim()}`;
}

/**
 * Remember a user correction for a raw page title as an alias (CS-077),
 * so subsequent scrobbles for that same page automatically apply it.
 */
export async function saveCorrection(
  rawTitle: string,
  correction: PositionCorrection,
): Promise<void> {
  await set(correctionAliasKey(rawTitle), correction);
}

export async function getCorrection(rawTitle: string): Promise<PositionCorrection | undefined> {
  return (await get(correctionAliasKey(rawTitle))) as PositionCorrection | undefined;
}

/** One occurrence only: absolute numbering or split-season corrections require explicit review.
 * The raw observed unit is kept; existing jobs and receipts are never rewritten.
 */
export async function mapPendingUnit(id: string, correction: PositionCorrection): Promise<boolean> {
  if (!usesLedger()) return false;
  const fields = Object.entries(correction);
  if (
    !fields.length ||
    fields.some(
      ([key, value]) =>
        !['season', 'episode', 'chapter'].includes(key) ||
        typeof value !== 'number' ||
        !Number.isFinite(value) ||
        value < (key === 'season' ? 0 : 1) ||
        value > Number.MAX_SAFE_INTEGER ||
        (key !== 'chapter' && !Number.isSafeInteger(value)),
    )
  )
    return false;
  return (await applicationLedger()).mutate(id, (prior) => {
    const row = prior.event;
    if (
      !row ||
      row.startedOnly ||
      isLocalOnlyOccurrence(row) ||
      row.status !== 'needs-confirmation' ||
      prior.jobs.length ||
      prior.receipts.length ||
      prior.archiveReceipts?.length
    )
      return null;
    const allowed =
      row.state.kind === 'show'
        ? ['season', 'episode']
        : row.state.kind === 'anime'
          ? ['episode']
          : row.state.kind === 'manga' || row.state.kind === 'novel'
            ? ['chapter']
            : [];
    if (fields.some(([key]) => !allowed.includes(key))) return null;
    return {
      ...prior,
      event: {
        ...row,
        capturedUnit: row.capturedUnit ?? {
          season: row.state.season,
          episode: row.state.episode,
          chapter: row.state.chapter,
        },
        state: { ...row.state, ...correction },
        corrected: true,
      },
    };
  });
}
