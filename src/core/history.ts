import {
  startTitleReviewSnapshot,
  startTitleReviewToken,
  validStartTitleReviewToken,
} from './start-title-review';
import { isManualHistoryRecord } from './manual-history-record';
import { sourceMediaKey } from './media-identity';
import { resumeSource } from './resume-source';
import { inspectEpisodeDelivery } from './unit-rules';
import { applicationLedger, usesLedger } from './ledger/runtime';
import type { HistoryClearReview, HistoryEditReview } from './ledger/ledger';
import { get, set, update, withStorageLock } from './storage';
import { getUndoWindowMs, hasTakenDelivery, isCancelledEvent, withQueueState } from './queue';
import type { PositionCorrection } from './confirmation';
import type { MediaKind, ScrobbleEvent } from '../types';

/** Cap on the local log, per ARCHITECTURE.md section 9: oldest entries fall off the end. */
export const HISTORY_LIMIT = 5000;

/** Keep the newest `HISTORY_LIMIT` entries; the store itself is oldest-first. */
export function capHistory(events: ScrobbleEvent[]): ScrobbleEvent[] {
  return events.length <= HISTORY_LIMIT ? events : events.slice(events.length - HISTORY_LIMIT);
}

/**
 * Append to the local log, oldest entry first, bounded by `HISTORY_LIMIT`. Every writer goes
 * through here so the cap cannot be forgotten in one path (it was, before CS-068).
 */
export async function appendHistory(...events: ScrobbleEvent[]): Promise<void> {
  if (usesLedger()) {
    const ledger = await applicationLedger();
    for (const event of events) {
      await ledger.mutate(event.id, (prior) => (prior.event ? null : { ...prior, event }));
    }
    return;
  }
  await update('history', (current) => {
    const map = new Map<string, ScrobbleEvent>();
    for (const item of current ?? []) map.set(item.id, item);
    for (const item of events) map.set(item.id, item);
    return capHistory([...map.values()]);
  });
}

/**
 * Newest-first view of history for the popup and options lists. History is stored in
 * append order, so the tail is the recent end; tie-break on id to stay stable when two
 * events share a createdAt millisecond. Deduplicates by id so legacy duplicates never crash UI keys.
 */
export function newestFirst(events: readonly ScrobbleEvent[], limit?: number): ScrobbleEvent[] {
  const ordered = [...events].sort(
    (a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0),
  );
  const seen = new Set<string>();
  const unique: ScrobbleEvent[] = [];
  for (const event of ordered) {
    if (seen.has(event.id)) continue;
    seen.add(event.id);
    unique.push(event);
  }
  return limit === undefined ? unique : unique.slice(0, Math.max(0, limit));
}

export interface PeriodFilter {
  since?: number;
  until?: number;
}

/** Pure period filter over createdAt (epoch milliseconds inclusive). */
export function filterHistoryByPeriod(
  events: readonly ScrobbleEvent[],
  period: PeriodFilter,
): ScrobbleEvent[] {
  return events.filter((event) => {
    if (period.since !== undefined && event.createdAt < period.since) return false;
    if (period.until !== undefined && event.createdAt > period.until) return false;
    return true;
  });
}

/** Case-insensitive substring match on the raw page title; empty query keeps everything. */
export function filterHistory(events: ScrobbleEvent[], query: string): ScrobbleEvent[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return events;
  return events.filter(
    (event) =>
      event.state.rawTitle.toLowerCase().includes(needle) ||
      event.resolved?.title.toLowerCase().includes(needle),
  );
}

/**
 * Delete local history and prevent any further claims for this event. An already
 * dispatched remote request cannot be undone.
 */
export async function deleteHistoryEntry(id: string): Promise<void> {
  if (usesLedger()) {
    await (await applicationLedger()).delete(id);
    return;
  }
  await withStorageLock('sessions', async () => {
    await withQueueState(async () => {
      await closeCapturedSessions(new Set([id]));
      await update('queue', (current) => current?.filter((event) => event.id !== id) ?? []);
      await update('history', (current) => current?.filter((event) => event.id !== id) ?? []);
    });
  });
}

export async function previewHistoryClear(): Promise<HistoryClearReview> {
  return (await applicationLedger()).previewHistoryClear();
}

/** Local-only wipe with reviewed scope; the legacy in-memory harness keeps its old API. */
export async function clearHistory(review?: HistoryClearReview): Promise<boolean> {
  if (usesLedger()) {
    return review ? (await applicationLedger()).clearReviewedHistory(review) : false;
  }
  await withStorageLock('sessions', async () => {
    await withQueueState(async () => {
      await closeCapturedSessions(new Set(((await get('history')) ?? []).map((event) => event.id)));
      await update('queue', () => []);
      await update('history', () => []);
    });
  });
  return true;
}

/** Both locks are held. Persist closure before deleting a captured occurrence. */
async function closeCapturedSessions(ids: Set<string>): Promise<void> {
  const sessions = await get('sessions');
  if (!sessions) return;
  let changed = false;
  for (const session of Object.values(sessions)) {
    if (session.occurrenceId && ids.has(session.occurrenceId) && !session.scrobbled) {
      session.scrobbled = true;
      changed = true;
    }
  }
  if (changed) await set('sessions', sessions);
}

/** Numbers explicitly bound to destination rules stay immutable while waiting to send. */
export function hasQueuedEpisodeMapping(entry: ScrobbleEvent): boolean {
  return entry.status === 'queued' && Boolean(Object.keys(entry.destinationUnits ?? {}).length);
}

function samePosition(a: ScrobbleEvent['state'], b: ScrobbleEvent['state']): boolean {
  return a.season === b.season && a.episode === b.episode && a.chapter === b.chapter;
}

export class HistoryEditChanged extends Error {
  constructor() {
    super('This History entry or its delivery changed. Nothing was saved.');
    this.name = 'HistoryEditChanged';
  }
}

function legacyHistoryBasis(entry: ScrobbleEvent, queued?: ScrobbleEvent) {
  return JSON.stringify([entry, queued]);
}

export async function reviewHistoryEdit(id: string): Promise<HistoryEditReview | null> {
  if (usesLedger()) return (await applicationLedger()).reviewHistoryEdit(id);
  let review: HistoryEditReview | null = null;
  await withQueueState(async () => {
    const entry = (await get('history'))?.find((row) => row.id === id);
    if (!entry) return;
    const queued = (await get('queue'))?.find((row) => row.id === id);
    review = { entry, basis: legacyHistoryBasis(entry, queued), hasArchivedReceipts: false };
  });
  return review;
}

/**
 * Correct an existing scrobble's position fields (CS-077).
 * The occurrence ID and accepted receipts are immutable. A one-off edit does not
 * become a title-wide correction for future episodes.
 */
export async function correctHistoryEntry(
  id: string,
  correction: PositionCorrection,
  reviewed?: HistoryEditReview,
): Promise<ScrobbleEvent | null> {
  for (const [field, value] of Object.entries(correction)) {
    if (
      value !== undefined &&
      (!Number.isFinite(value) || value < 0 || (field !== 'chapter' && !Number.isInteger(value)))
    ) {
      return null;
    }
  }
  let result: ScrobbleEvent | null = null;
  if (usesLedger()) {
    if (!reviewed || reviewed.entry.id !== id) return null;
    const ledger = await applicationLedger();
    const undoUntil = Date.now() + (await getUndoWindowMs());
    const saved = await ledger.mutateReviewedHistory(id, reviewed.basis, (prior, archived) => {
      const entry = prior.event;
      if (
        !entry ||
        isManualHistoryRecord(entry) ||
        entry.startedOnly ||
        isCancelledEvent(entry) ||
        entry.status === 'needs-confirmation' ||
        prior.jobs.some((job) => job.status === 'inflight' || job.backfill !== undefined) ||
        (prior.jobs.length > 0 && !!Object.keys(entry.destinationUnits ?? {}).length) ||
        prior.receipts.some((receipt) => receipt.outcome === 'uncertain') ||
        (prior.jobs.length &&
          (archived || prior.receipts.some((receipt) => receipt.outcome === 'ok')))
      )
        return null;
      const correctedState = {
        ...entry.state,
        ...(correction.season !== undefined ? { season: correction.season } : {}),
        ...(correction.episode !== undefined ? { episode: correction.episode } : {}),
        ...(correction.chapter !== undefined ? { chapter: correction.chapter } : {}),
      };
      if (samePosition(correctedState, entry.state)) {
        result = entry;
        return null; // A no-op must not renew undo or reset an existing delivery attempt.
      }
      const sent = entry.status === 'sent' || prior.receipts.some((row) => row.outcome === 'ok');
      if (sent || !prior.jobs.length) {
        result = {
          ...entry,
          state: correctedState,
          corrected: true,
          ...(sent ? { status: 'sent' as const } : { resolutionPending: false }),
        };
        return { ...prior, event: result };
      }
      if (
        inspectEpisodeDelivery(
          {
            ...entry,
            state: correctedState,
            destinationIds: prior.jobs.map((job) => job.backendId),
          },
          [],
        ).reason
      )
        return null;
      result = {
        ...entry,
        state: correctedState,
        corrected: true,
        resolutionPending: false,
        status: 'queued',
        attempts: 0,
        delivered: {},
        backendRetry: {},
        undoUntil,
        nextAttemptAt: undoUntil,
        lastError: undefined,
      };
      return {
        ...prior,
        event: result,
        receipts: [],
        jobs: prior.jobs.map((job) => ({
          eventId: id,
          backendId: job.backendId,
          ...(job.accountId === undefined ? {} : { accountId: job.accountId }),
          status: 'pending',
          attempts: 0,
          nextAttemptAt: undoUntil,
        })),
      };
    });
    if (saved === 'changed') throw new HistoryEditChanged();
    return result;
  }
  await withQueueState(async () => {
    const history = (await get('history')) ?? [];
    const entry = history.find((e) => e.id === id);
    const active = ((await get('queue')) ?? []).find((e) => e.id === id);
    if (reviewed && (!entry || reviewed.basis !== legacyHistoryBasis(entry, active)))
      throw new HistoryEditChanged();
    if (
      !entry ||
      isManualHistoryRecord(entry) ||
      isCancelledEvent(entry) ||
      entry.status === 'needs-confirmation'
    )
      return;
    if (
      (active &&
        (hasTakenDelivery(active) || Object.keys(active.destinationUnits ?? {}).length > 0)) ||
      Object.values(entry.delivered).some((s) => s === 'inflight' || s === 'uncertain')
    )
      return;

    const correctedState = {
      ...entry.state,
      ...(correction.season !== undefined ? { season: correction.season } : {}),
      ...(correction.episode !== undefined ? { episode: correction.episode } : {}),
      ...(correction.chapter !== undefined ? { chapter: correction.chapter } : {}),
    };

    if (samePosition(correctedState, entry.state)) {
      result = entry;
      return;
    }
    const wasDelivered = entry.status === 'sent' || Object.values(entry.delivered).includes('ok');

    let updated: ScrobbleEvent;
    if (wasDelivered) {
      updated = {
        ...entry,
        state: correctedState,
        status: 'sent',
        corrected: true,
      };
    } else if (!active) {
      // An edit is not an implicit send. Invalidate any outstanding resolver attempt.
      updated = { ...entry, state: correctedState, corrected: true, resolutionPending: false };
    } else {
      updated = {
        ...entry,
        state: correctedState,
        resolutionPending: false,
        status: 'queued',
        attempts: 0,
        delivered: {},
        backendRetry: {},
        undoUntil: Date.now() + (await getUndoWindowMs()),
        nextAttemptAt: undefined,
        lastError: undefined,
      };
      updated.nextAttemptAt = updated.undoUntil;
      await update('queue', (current) => {
        const q = (current ?? []).filter((e) => e.id !== id);
        return [...q, updated];
      });
    }

    await update('history', (current) => {
      return (current ?? []).map((e) => (e.id === id ? updated : e));
    });

    result = updated;
  });
  return result;
}

/** A local-only title/type correction must never silently change a provider identity. */
export function canEditLocalMetadata(entry: ScrobbleEvent): boolean {
  return (
    entry.status === 'pending' &&
    !isManualHistoryRecord(entry) &&
    !entry.startedOnly &&
    entry.resolutionPending !== true &&
    !entry.destinationIds?.length &&
    !Object.values(entry.delivered).some(Boolean) &&
    !isCancelledEvent(entry)
  );
}

export async function correctLocalMetadata(
  id: string,
  input: { title: string; kind: MediaKind },
  reviewed?: HistoryEditReview,
): Promise<ScrobbleEvent | null> {
  const title = input.title.trim();
  if (
    !title ||
    title.length > 500 ||
    !['movie', 'show', 'anime', 'manga', 'novel'].includes(input.kind)
  ) {
    return null;
  }
  function corrected(entry: ScrobbleEvent): ScrobbleEvent {
    const state = { ...entry.state, kind: input.kind };
    if (input.kind === 'manga' || input.kind === 'novel') {
      delete state.season;
      delete state.episode;
      delete state.duration;
      delete state.position;
    } else {
      delete state.chapter;
      delete state.volume;
      if (input.kind === 'movie') {
        delete state.season;
        delete state.episode;
      }
    }
    return {
      ...entry,
      state,
      resolved: { title, kind: input.kind, ids: {}, confidence: 1, source: 'user' },
      corrected: true,
      resolutionPending: false,
    };
  }
  let result: ScrobbleEvent | null = null;
  if (usesLedger()) {
    if (!reviewed || reviewed.entry.id !== id) return null;
    const saved = await (
      await applicationLedger()
    ).mutateReviewedHistory(id, reviewed.basis, (prior, archived) => {
      const entry = prior.event;
      if (!entry || !canEditLocalMetadata(entry) || prior.jobs.length || prior.receipts.length) {
        return null;
      }
      if (archived) return null;
      result = corrected(entry);
      return { ...prior, event: result };
    });
    if (saved === 'changed') throw new HistoryEditChanged();
    return saved === 'written' ? result : null;
  }
  await withQueueState(async () => {
    const active = ((await get('queue')) ?? []).find((row) => row.id === id);
    const current = ((await get('history')) ?? []).find((row) => row.id === id);
    if (reviewed && (!current || reviewed.basis !== legacyHistoryBasis(current, active)))
      throw new HistoryEditChanged();
    if (active) return;
    await update('history', (rows) =>
      (rows ?? []).map((entry) => {
        if (entry.id !== id || !canEditLocalMetadata(entry)) return entry;
        result = corrected(entry);
        return result;
      }),
    );
  });
  return result;
}

/** Edit a local start without altering raw capture, coverage, or an already resolved delivery. */
export async function requestStartReview(
  id: string,
  rawTitle: string,
  expected: string,
): Promise<string | undefined> {
  const title = rawTitle.trim();
  if (!title || title.length > 500 || !usesLedger() || !validStartTitleReviewToken(expected))
    return undefined;
  const ledger = await applicationLedger();
  const current = await ledger.getEvent(id);
  if (!current) return undefined;
  const shown = startTitleReviewSnapshot(current);
  if ((await startTitleReviewToken(shown)) !== expected) return undefined;

  const saved = await ledger.mutateReviewedHistory(
    id,
    (entry) => startTitleReviewSnapshot(entry) === shown,
    (prior, archived) => {
      if (
        !prior.event?.startedOnly ||
        prior.event.status !== 'pending' ||
        prior.event.resolutionPending ||
        prior.event.resolved ||
        Object.values(prior.event.delivered).some(Boolean) ||
        prior.jobs.length ||
        prior.receipts.length ||
        archived
      )
        return null;
      return { ...prior, event: { ...prior.event, reviewTitle: title } };
    },
  );
  // Bind the follow-up proof to the edit just committed, never read a newer title back into a page.
  return saved === 'written'
    ? startTitleReviewToken(startTitleReviewSnapshot({ ...current, reviewTitle: title }))
    : undefined;
}

/** Latest actionable start per source unit. A newer completion supersedes an old start. */
export function continueItems(events: readonly ScrobbleEvent[], limit = 12): ScrobbleEvent[] {
  if (limit <= 0) return [];
  const seen = new Set<string>();
  const result: ScrobbleEvent[] = [];
  for (const row of newestFirst(events)) {
    const state = row.state;
    const key =
      sourceMediaKey(state) ??
      JSON.stringify([
        state.connectorId,
        state.kind,
        state.url,
        state.rawTitle,
        state.season,
        state.episode,
        state.chapter,
      ]);
    if (seen.has(key)) continue;
    seen.add(key);
    if (!row.startedOnly || row.status !== 'pending' || isCancelledEvent(row) || !resumeSource(row))
      continue;
    result.push(row);
    if (result.length >= limit) break;
  }
  return result;
}
