import { sourceMediaKey } from './media-identity';
import { browser } from 'wxt/browser';
import { applicationLedger, usesLedger } from './ledger/runtime';
import { get, set, update, withStorageLock } from './storage';
import { generateOccurrenceId } from './id';
import { loadSitePolicies, policyFor, restrictThresholds } from './site-policy';
import { appendHistory } from './history';
import { cancelEvent, withQueueState } from './queue';
import { isParkedPlayback, parkedPlaybackKey, trimParkedPlayback } from './session/parked-playback';
import type { MediaState, NowPlayingTransition, ScrobbleEvent, TrackerSession } from '../types';

export interface ScrobbleThresholds {
  videoThreshold: number;
  minDurationSeconds: number;
  readingThreshold: number;
  readingDwellSeconds: number;
}

export const DEFAULT_THRESHOLDS: ScrobbleThresholds = {
  videoThreshold: 0.8,
  minDurationSeconds: 60,
  readingThreshold: 0.9,
  readingDwellSeconds: 30,
};

/** "the player reaches the end": progress within a rounding step of 1. */
const END_EPSILON = 0.999;

export function resolveThresholds(custom?: Partial<ScrobbleThresholds>): ScrobbleThresholds {
  return {
    videoThreshold:
      typeof custom?.videoThreshold === 'number' &&
      Number.isFinite(custom.videoThreshold) &&
      custom.videoThreshold >= 0 &&
      custom.videoThreshold <= 1
        ? custom.videoThreshold
        : DEFAULT_THRESHOLDS.videoThreshold,
    minDurationSeconds:
      typeof custom?.minDurationSeconds === 'number' &&
      Number.isFinite(custom.minDurationSeconds) &&
      custom.minDurationSeconds > 0
        ? custom.minDurationSeconds
        : DEFAULT_THRESHOLDS.minDurationSeconds,
    readingThreshold:
      typeof custom?.readingThreshold === 'number' &&
      Number.isFinite(custom.readingThreshold) &&
      custom.readingThreshold >= 0 &&
      custom.readingThreshold <= 1
        ? custom.readingThreshold
        : DEFAULT_THRESHOLDS.readingThreshold,
    readingDwellSeconds:
      typeof custom?.readingDwellSeconds === 'number' &&
      Number.isFinite(custom.readingDwellSeconds) &&
      custom.readingDwellSeconds > 0
        ? custom.readingDwellSeconds
        : DEFAULT_THRESHOLDS.readingDwellSeconds,
  };
}

export function validateThresholds(input: Partial<ScrobbleThresholds>): {
  valid: boolean;
  error?: string;
  thresholds?: ScrobbleThresholds;
} {
  if (input.videoThreshold !== undefined) {
    if (
      typeof input.videoThreshold !== 'number' ||
      !Number.isFinite(input.videoThreshold) ||
      input.videoThreshold < 0 ||
      input.videoThreshold > 1
    ) {
      return { valid: false, error: 'Video threshold must be between 0 and 1' };
    }
  }
  if (input.minDurationSeconds !== undefined) {
    if (
      typeof input.minDurationSeconds !== 'number' ||
      !Number.isFinite(input.minDurationSeconds) ||
      input.minDurationSeconds <= 0
    ) {
      return { valid: false, error: 'Minimum duration must be positive seconds' };
    }
  }
  if (input.readingThreshold !== undefined) {
    if (
      typeof input.readingThreshold !== 'number' ||
      !Number.isFinite(input.readingThreshold) ||
      input.readingThreshold < 0 ||
      input.readingThreshold > 1
    ) {
      return { valid: false, error: 'Reading threshold must be between 0 and 1' };
    }
  }
  if (input.readingDwellSeconds !== undefined) {
    if (
      typeof input.readingDwellSeconds !== 'number' ||
      !Number.isFinite(input.readingDwellSeconds) ||
      input.readingDwellSeconds <= 0
    ) {
      return { valid: false, error: 'Reading dwell must be positive seconds' };
    }
  }
  return { valid: true, thresholds: resolveThresholds(input) };
}

export async function getThresholds(): Promise<ScrobbleThresholds> {
  const settings = (await get('settings')) as
    { thresholds?: Partial<ScrobbleThresholds> } | undefined;
  return resolveThresholds(settings?.thresholds);
}

const SESSION_TTL = 24 * 60 * 60 * 1000;
/** An explicit reading reread starts only near the beginning of the chapter. */
const REREAD_START_PROGRESS = 0.1;

export function sessionKey(state: Pick<MediaState, 'url' | 'connectorId'>, tabId?: number): string {
  let origin = state.url;
  try {
    origin = new URL(state.url).origin;
  } catch {
    // Invalid or absent URL is only tolerated by old local fixtures.
  }
  return `${tabId ?? 'origin'}:${origin}:${state.connectorId}`;
}

export function selectSession(
  sessions: Record<string, TrackerSession>,
  tabId?: number,
  url?: string,
): [string, TrackerSession] | undefined {
  const recent = Object.entries(sessions)
    .filter(
      ([key, session]) => !isParkedPlayback(key) && Date.now() - session.lastSeenAt <= SESSION_TTL,
    )
    .sort((a, b) => b[1].lastSeenAt - a[1].lastSeenAt);
  if (tabId === undefined) return recent[0];
  // A popup on a new or navigated tab must never show another tab's previous media.
  return recent.find(([, session]) => {
    if (session.tabId !== tabId) return false;
    if (url === undefined || session.url === url) return true;
    const source = sourceMediaKey(session);
    return source !== undefined && source === sourceMediaKey({ ...session, url });
  });
}

/** Import legacy state once without guessing a tab identity. */
export async function migrateSessions(): Promise<void> {
  if (usesLedger()) {
    await applicationLedger();
    return;
  }
  await withStorageLock('sessions', async () => {
    const legacy = await get('session');
    if (!legacy) return;
    const sessions = (await get('sessions')) ?? {};
    const key = sessionKey(legacy);
    if (!sessions[key] && Date.now() - legacy.lastSeenAt <= SESSION_TTL) {
      await set('sessions', { ...sessions, [key]: legacy });
    }
    await browser.storage.local.remove('session');
  });
}

/**
 * Reserve an occurrence ID durably before the completion write. History is committed
 * before the session is marked completed. A restart reuses the reserved ID, never
 * a title/date digest. Network work is outside both locks.
 */
export interface CaptureArbitration {
  occurrenceId?: string;
  explicitReplay?: boolean;
  nativeVideoDocument?: string;
  attentionInterruptedAt?: number;
}

function priorState(session: TrackerSession): MediaState {
  return {
    connectorId: session.connectorId,
    kind: session.kind,
    url: session.url,
    rawTitle: session.rawTitle,
    ...(session.season !== undefined ? { season: session.season } : {}),
    ...(session.episode !== undefined ? { episode: session.episode } : {}),
    ...(session.chapter !== undefined ? { chapter: session.chapter } : {}),
    progress: session.lastProgress ?? session.bestProgress,
    paused: session.lastPaused === true,
    capturedAt: session.lastSeenAt,
    ...(session.lastDuration !== undefined ? { duration: session.lastDuration } : {}),
  };
}

/**
 * Explicit now-playing transitions for one tracker step. A completion is a stop
 * for now playing; the provider stop stays below the history threshold so the
 * completion delivery remains the only history write for the occurrence.
 */
export function nowPlayingTransitions(
  previous: TrackerSession | undefined,
  next: { session: TrackerSession | null; event: ScrobbleEvent | null },
  state: MediaState,
  occurrenceId: string,
  continuing: boolean,
): NowPlayingTransition[] {
  const transitions: NowPlayingTransition[] = [];
  const stop = (id: string | undefined, stopped: MediaState) => {
    if (id && !transitions.some((row) => row.phase === 'stop' && row.occurrenceId === id)) {
      transitions.push({ occurrenceId: id, phase: 'stop', state: stopped });
    }
  };
  if (next.session && next.session === previous) return transitions;
  if (previous && !continuing) stop(previous.occurrenceId, priorState(previous));
  if (!next.session || next.session.cancelled) {
    stop(previous?.occurrenceId ?? (next.session ? occurrenceId : undefined), state);
  } else if (!continuing) {
    transitions.push({ occurrenceId, phase: 'start', state });
    if (next.event) stop(occurrenceId, state);
  } else if (next.event) {
    stop(occurrenceId, state);
  } else if (previous!.lastPaused !== state.paused) {
    transitions.push({ occurrenceId, phase: state.paused ? 'pause' : 'start', state });
  }
  return transitions;
}

export async function trackHeartbeat(
  state: MediaState,
  tabId?: number,
  canCapture?: () => Promise<boolean>,
  onDecision?: (decision: { shortPlayback: boolean; thresholdMet: boolean }) => void,
  arbitration?: CaptureArbitration,
  onNowPlaying?: (transition: NowPlayingTransition) => Promise<void> | void,
  onAdmitted?: (occurrenceId: string) => void,
): Promise<ScrobbleEvent | null> {
  await migrateSessions();
  const thresholds = restrictThresholds(
    await getThresholds(),
    policyFor(state.url, await loadSitePolicies()),
  );
  const key = sessionKey(state, tabId);
  let result: ScrobbleEvent | null = null;
  let transitions: NowPlayingTransition[] = [];
  let applied = false;
  let admittedOccurrence: string | undefined;
  await withStorageLock('sessions', async () => {
    if (canCapture && !(await canCapture())) return;
    const originalSessions = (await get('sessions')) ?? {};
    const sessions = Object.fromEntries(
      Object.entries(originalSessions).filter(
        ([, session]) => state.capturedAt - session.lastSeenAt <= SESSION_TTL,
      ),
    );
    const active = sessions[key];
    let previous = active;
    const nativeVideo = usesLedger() ? arbitration?.nativeVideoDocument : undefined;
    const parkedKey = nativeVideo ? parkedPlaybackKey(key, nativeVideo) : undefined;
    const parked = parkedKey ? sessions[parkedKey] : undefined;
    const restoring =
      parked && active?.nativeVideoDocument !== nativeVideo && sameIdentity(parked, state);
    if (restoring) previous = parked;
    const legacyKey = sessionKey(state);
    if (!previous && tabId !== undefined && sessions[legacyKey]?.tabId === undefined) {
      const legacy = sessions[legacyKey];
      if (legacy && sameIdentity(legacy, state)) {
        previous = legacy;
        delete sessions[legacyKey];
      }
    }
    if (previous && state.capturedAt < previous.lastSeenAt) return;
    const ended: TrackerSession[] = restoring && active ? [active] : [];
    let replayedOccurrence: string | undefined;
    let localReread = false;
    if (previous?.rereadRequestedAt !== undefined && sameIdentity(previous, state)) {
      // Consume the request only from an active near-start sample; reopening at the end
      // of a chapter must not start a reread.
      if (
        state.capturedAt <= previous.rereadRequestedAt ||
        state.paused ||
        !(state.progress <= REREAD_START_PROGRESS)
      )
        return;
      localReread = true;
      replayedOccurrence = previous.occurrenceId;
      if (previous.occurrenceId) ended.push(previous);
      previous = undefined;
    }
    // Only an explicit replay of completed video can reset its observed coverage.
    if (
      previous &&
      (previous.scrobbled || previous.cancelled) &&
      sameIdentity(previous, state) &&
      arbitration?.explicitReplay &&
      state.kind !== 'novel' &&
      state.kind !== 'manga' &&
      !state.paused &&
      state.progress <= 0.1
    ) {
      replayedOccurrence = previous.occurrenceId;
      if (previous.occurrenceId) ended.push(previous);
      previous = undefined;
    }
    if (!previous && state.paused) {
      onDecision?.({ shortPlayback: false, thresholdMet: false });
      return;
    }
    const attentionInterrupted =
      previous !== undefined &&
      arbitration?.attentionInterruptedAt !== undefined &&
      arbitration.attentionInterruptedAt >= previous.lastSeenAt;
    const next = step(previous, state, thresholds, attentionInterrupted);
    onDecision?.({
      shortPlayback:
        state.kind !== 'novel' &&
        state.kind !== 'manga' &&
        (state.duration === undefined || state.duration < thresholds.minDurationSeconds),
      thresholdMet: Boolean(next.event || next.session?.scrobbled),
    });
    // step returns the original object for rejected samples (ads, invalid duration,
    // malformed progress). Never reassign its occurrence ID or manufacture a start.
    if (next.session && next.session === previous) return;
    const continuing = previous !== undefined && sameIdentity(previous, state);
    const occurrenceId =
      previous && continuing
        ? (previous.occurrenceId ?? generateOccurrenceId(previous.startedAt))
        : arbitration?.occurrenceId && arbitration.occurrenceId !== replayedOccurrence
          ? arbitration.occurrenceId
          : generateOccurrenceId(state.capturedAt);
    if (
      !state.paused &&
      next.session &&
      !next.session.cancelled &&
      (!next.session.scrobbled || next.event)
    ) {
      admittedOccurrence = occurrenceId;
    }
    if (next.session) {
      next.session.occurrenceId = occurrenceId;
      next.session.tabId = tabId;
      if (nativeVideo) next.session.nativeVideoDocument = nativeVideo;
      if (localReread) next.session.localReread = true;
    }
    const endedStops: NowPlayingTransition[] = ended.flatMap((session) =>
      session.occurrenceId
        ? [
            {
              occurrenceId: session.occurrenceId,
              phase: 'stop' as const,
              state: priorState(session),
            },
          ]
        : [],
    );
    const stopped = new Set(endedStops.map((row) => row.occurrenceId));
    transitions = [
      ...endedStops,
      ...nowPlayingTransitions(previous, next, state, occurrenceId, continuing).filter(
        (row) => !(row.phase === 'stop' && stopped.has(row.occurrenceId)),
      ),
    ];
    if (usesLedger()) {
      const started =
        next.session && !continuing && !next.session.cancelled && !next.session.scrobbled
          ? {
              ...makeEvent(next.session, state),
              id: occurrenceId,
              startedOnly: true,
              resolutionPending: false,
            }
          : undefined;
      const event = next.event
        ? { ...next.event, id: occurrenceId, resolutionPending: !next.event.localReread }
        : started;
      // Refresh incomplete local history without announcing a new capture or enqueuing it.
      const checkpoint =
        !event &&
        continuing &&
        next.session &&
        !next.session.cancelled &&
        !next.session.scrobbled &&
        (!(state.kind === 'novel' || state.kind === 'manga') || !state.paused)
          ? {
              ...makeEvent(next.session, state),
              id: occurrenceId,
              startedOnly: true,
              resolutionPending: false,
            }
          : undefined;
      if (next.session) sessions[key] = next.session;
      else delete sessions[key];
      if (nativeVideo && tabId !== undefined) {
        if (parkedKey) delete sessions[parkedKey];
        if (
          active?.nativeVideoDocument &&
          active.nativeVideoDocument !== nativeVideo &&
          active.occurrenceId &&
          active.occurrenceId !== next.session?.occurrenceId
        ) {
          sessions[parkedPlaybackKey(key, active.nativeVideoDocument)] = {
            ...active,
            lastPaused: true,
          };
        }
        trimParkedPlayback(sessions, tabId);
      }
      const ledger = await applicationLedger();
      if (canCapture && !(await canCapture())) return;
      const committed = await ledger.changeSessions((current) => {
        if (JSON.stringify(current) !== JSON.stringify(originalSessions)) return null;
        return { sessions, event, checkpoint };
      });
      if (committed) applied = true;
      if (committed && event) result = (await ledger.getEvent(event.id)) ?? null;
      return;
    }
    if (next.event) {
      const event = { ...next.event, id: occurrenceId, resolutionPending: !next.event.localReread };
      // Reserve the ID on the previous session before writing history. A failed history
      // write leaves the prior session retryable, including its observed coverage.
      if (previous) {
        await set('sessions', { ...sessions, [key]: { ...previous, occurrenceId, tabId } });
      }
      await withQueueState(async () => {
        const existing = ((await get('history')) ?? []).find((row) => row.id === event.id);
        if (!existing) {
          await appendHistory(event);
          result = event;
        }
      });
    }
    if (next.session) sessions[key] = next.session;
    else delete sessions[key];
    await set('sessions', sessions);
    applied = true;
  });
  if (applied && admittedOccurrence) onAdmitted?.(admittedOccurrence);
  if (applied && onNowPlaying) {
    for (const transition of transitions) {
      try {
        await onNowPlaying(transition);
      } catch {
        // Provider now-playing is ephemeral and never breaks local tracking.
      }
    }
  }
  return result;
}

/** Explicit local reread of a completed stable-source chapter in the active tab. */
export async function requestLocalReread(
  tabId: number,
  url: string,
  occurrenceId: string,
  canCapture: () => Promise<boolean>,
): Promise<boolean> {
  await migrateSessions();
  let accepted = false;
  await withStorageLock('sessions', async () => {
    if (!(await canCapture())) return;
    const now = Date.now();
    const transition = (current: Record<string, TrackerSession>) => {
      const selected = selectSession(current, tabId, url);
      if (!selected) return null;
      const [key, prior] = selected;
      if (
        prior.kind !== 'manga' ||
        !sourceMediaKey(prior) ||
        !prior.scrobbled ||
        prior.cancelled ||
        prior.occurrenceId !== occurrenceId ||
        prior.rereadRequestedAt !== undefined ||
        now - prior.lastSeenAt > 60_000
      )
        return null;
      return {
        sessions: { ...current, [key]: { ...prior, rereadRequestedAt: now } },
      };
    };
    if (usesLedger()) {
      accepted = await (await applicationLedger()).changeSessions(transition);
      return;
    }
    const next = transition((await get('sessions')) ?? {});
    if (!next) return;
    await set('sessions', next.sessions);
    accepted = true;
  });
  return accepted;
}

/**
 * Persist a tracking cancellation before the capture exists. A simultaneous completed
 * capture is cancelled through the existing receipt-aware queue path, never erased blindly.
 */
export async function cancelTracking(
  state: MediaState,
  tabId: number,
  onNowPlaying?: (transition: NowPlayingTransition) => Promise<void> | void,
): Promise<boolean> {
  let accepted = false;
  let completed: string | undefined;
  let started: string | undefined;
  let cancelledOccurrence: string | undefined;
  await migrateSessions();
  await withStorageLock('sessions', async () => {
    const key = sessionKey(state, tabId);
    const transition = (current: Record<string, TrackerSession>) => {
      const previous = current[key];
      if (previous && !sameIdentity(previous, state)) return null;
      if (previous?.scrobbled) {
        completed = previous.occurrenceId;
        cancelledOccurrence = previous.occurrenceId;
        return null;
      }
      if (previous?.cancelled) {
        accepted = true;
        cancelledOccurrence = previous.occurrenceId;
        return null;
      }
      const session = previous ?? freshSession(state);
      started = previous?.occurrenceId;
      const occurrenceId = session.occurrenceId ?? generateOccurrenceId(session.startedAt);
      cancelledOccurrence = previous?.occurrenceId ?? occurrenceId;
      return {
        sessions: {
          ...current,
          [key]: {
            ...session,
            tabId,
            occurrenceId,
            cancelled: true,
          },
        },
      };
    };
    if (usesLedger()) {
      const ledger = await applicationLedger();
      const committed = await ledger.changeSessions(transition);
      accepted ||= committed;
    } else {
      const next = transition((await get('sessions')) ?? {});
      if (next) {
        await set('sessions', next.sessions);
        accepted = true;
      }
    }
  });
  if ((completed || accepted) && cancelledOccurrence && onNowPlaying) {
    try {
      await onNowPlaying({ occurrenceId: cancelledOccurrence, phase: 'stop', state });
    } catch {
      // Provider now-playing is ephemeral and never blocks cancellation.
    }
  }
  if (completed) return cancelEvent(completed);
  if (accepted && started && usesLedger()) {
    const row = await (await applicationLedger()).getEvent(started);
    if (row?.startedOnly) await cancelEvent(started);
  }
  return accepted;
}

function observedPlayback(
  previous: TrackerSession,
  state: MediaState,
): Pick<TrackerSession, 'watchedSeconds' | 'observedIntervals'> {
  const intervals = [...(previous.observedIntervals ?? [])];
  const elapsed = (state.capturedAt - previous.lastSeenAt) / 1000;
  const duration = state.duration ?? 0;
  const from = (previous.lastProgress ?? previous.bestProgress) * duration;
  const to = state.progress * duration;
  // Only plausible forward playback between adjacent active samples contributes.
  if (
    !previous.lastPaused &&
    previous.lastDuration === state.duration &&
    elapsed > 0 &&
    elapsed <= 30 &&
    to > from &&
    to - from <= elapsed * 2 + 2
  ) {
    intervals.push([from, to]);
  }
  const merged: Array<[number, number]> = [];
  for (const interval of intervals.sort((a, b) => a[0] - b[0])) {
    const tail = merged.at(-1);
    if (tail && interval[0] <= tail[1]) tail[1] = Math.max(tail[1], interval[1]);
    else merged.push([...interval]);
  }
  return {
    watchedSeconds: merged.reduce((total, [a, b]) => total + b - a, 0),
    observedIntervals: merged,
  };
}

/**
 * Pure transition so every rule is table-testable without storage. Returns the session to
 * persist (null clears it) and the event, if any, to record.
 */
export function step(
  previous: TrackerSession | undefined,
  state: MediaState,
  thresholds: ScrobbleThresholds = DEFAULT_THRESHOLDS,
  attentionInterrupted = false,
): { session: TrackerSession | null; event: ScrobbleEvent | null } {
  // Video content must have a valid finite duration >= minDurationSeconds; reading has no
  // duration field (progress is scroll depth 0..1).
  const isReading = state.kind === 'novel' || state.kind === 'manga';
  if (
    !Number.isFinite(state.progress) ||
    state.progress < 0 ||
    state.progress > 1 ||
    !Number.isSafeInteger(state.capturedAt) ||
    state.capturedAt < 0 ||
    !state.rawTitle.trim()
  ) {
    return { session: previous ?? null, event: null };
  }

  if (!isReading) {
    const knownVideo = state.connectorId === 'youtube' && sourceMediaKey(state) !== undefined;
    const durationValid =
      typeof state.duration === 'number' &&
      Number.isFinite(state.duration) &&
      state.duration >= thresholds.minDurationSeconds;
    // Only a known YouTube item may bypass the completion duration gate for local history.
    // Short generic previews and ads must not overwrite a normal playback session.
    const localStart =
      knownVideo &&
      ((state.live === true && state.duration === undefined && state.progress === 0) ||
        (typeof state.duration === 'number' &&
          Number.isFinite(state.duration) &&
          state.duration >= 5 &&
          state.duration < thresholds.minDurationSeconds));
    const changedToShort =
      previous &&
      sameIdentity(previous, state) &&
      (previous.lastDuration ?? 0) >= thresholds.minDurationSeconds &&
      !durationValid;
    if ((!durationValid && !localStart) || changedToShort) {
      return { session: previous ?? null, event: null };
    }
  }

  // Navigating away never supplies consumption evidence for the previous chapter.
  const continuing = previous !== undefined && sameIdentity(previous, state);
  // A session opens only on active playback; a paused or idle beat also closes out a
  // title change instead of opening the new identity half-watched.
  if (!continuing && state.paused) {
    return { session: null, event: null };
  }

  const prior: TrackerSession = previous && continuing ? previous : freshSession(state);
  if (isReading && state.paused) {
    return { session: { ...prior, lastSeenAt: state.capturedAt, lastPaused: true }, event: null };
  }
  const pageEvidence = isReading ? validPageEvidence(state) : undefined;
  // ponytail: bounded page set (512) covers the two-distinct-page gate; count pages only
  // if a stricter coverage rule is added later.
  const observedPages = pageEvidence
    ? addObservedPage(prior.observedPages, pageEvidence.page)
    : prior.observedPages;

  const session: TrackerSession = {
    ...prior,
    connectorId: state.connectorId,
    kind: state.kind,
    url: state.url,
    rawTitle: state.rawTitle,
    ...(state.chapter !== undefined ? { chapter: state.chapter } : {}),
    bestProgress: Math.max(prior.bestProgress, state.progress),
    lastSeenAt: state.capturedAt,
    ...(!isReading && continuing && !attentionInterrupted ? observedPlayback(prior, state) : {}),
    ...(isReading
      ? {
          readingDwellMs:
            (prior.readingDwellMs ?? 0) +
            (continuing && !attentionInterrupted ? activeReadingInterval(prior, state) : 0),
          ...(observedPages?.length ? { observedPages } : {}),
        }
      : {}),
    lastProgress: state.progress,
    lastPaused: state.paused,
    ...(state.duration !== undefined ? { lastDuration: state.duration } : {}),
  };

  if (session.scrobbled || session.cancelled) return { session, event: null };

  if (isReading) {
    return shouldScrobbleForReading(session, state, thresholds);
  }

  // An incomplete short/live observation is never promoted to provider completion.
  if (
    state.live ||
    state.duration === undefined ||
    state.duration < thresholds.minDurationSeconds
  ) {
    return { session, event: null };
  }
  const minimumObserved = Math.min(30, state.duration * 0.1);
  if (
    (session.watchedSeconds ?? 0) >= minimumObserved &&
    (session.bestProgress >= thresholds.videoThreshold || state.progress >= END_EPSILON)
  ) {
    session.scrobbled = true;
    return { session, event: makeEvent(session, state) };
  }
  return { session, event: null };
}

function activeReadingInterval(previous: TrackerSession, state: MediaState): number {
  const elapsed = state.capturedAt - previous.lastSeenAt;
  return !previous.lastPaused && !state.paused && elapsed > 0 && elapsed <= 30_000 ? elapsed : 0;
}

/** Reading: scrobble on sufficient observed active dwell and progress. */
function validPageEvidence(
  state: Pick<MediaState, 'page' | 'pages'>,
): { page: number; pages: number } | undefined {
  const { page, pages } = state;
  if (page === undefined || pages === undefined) return undefined;
  if (!Number.isSafeInteger(page) || !Number.isSafeInteger(pages)) return undefined;
  if (page < 1 || pages < page) return undefined;
  return { page, pages };
}

const MAX_OBSERVED_PAGES = 512;

function addObservedPage(existing: number[] | undefined, page: number): number[] {
  const pages = existing ?? [];
  if (pages.includes(page) || pages.length >= MAX_OBSERVED_PAGES) return pages;
  return [...pages, page].sort((a, b) => a - b);
}

function shouldScrobbleForReading(
  session: TrackerSession,
  state: MediaState,
  thresholds: ScrobbleThresholds = DEFAULT_THRESHOLDS,
): { session: TrackerSession; event: ScrobbleEvent | null } {
  // Also scrobble on reaching end of a chapter.
  const reachedEnd = state.progress >= END_EPSILON;

  const dwell = session.readingDwellMs ?? 0;
  if (state.paused) return { session, event: null };
  // Opening a multi-page chapter directly at its last page is not chapter coverage.
  // A one-page chapter has no second page to observe and keeps the normal dwell rule.
  const pageEvidence = validPageEvidence(state);
  if (pageEvidence && pageEvidence.pages > 1 && (session.observedPages?.length ?? 0) < 2) {
    return { session, event: null };
  }
  if (
    dwell >= thresholds.readingDwellSeconds * 1000 &&
    state.progress >= thresholds.readingThreshold
  ) {
    session.scrobbled = true;
    return { session, event: makeEvent(session, state) };
  }

  if (reachedEnd && dwell >= thresholds.readingDwellSeconds * 1000) {
    session.scrobbled = true;
    return { session, event: makeEvent(session, state) };
  }

  return { session, event: null };
}

function sameIdentity(session: TrackerSession, state: MediaState): boolean {
  if (session.kind !== state.kind) return false;
  const priorSource = sourceMediaKey(session);
  const nextSource = sourceMediaKey(state);
  if (priorSource || nextSource) return priorSource === nextSource;
  if (session.rawTitle !== state.rawTitle) return false;
  if (state.kind === 'novel' || state.kind === 'manga') {
    return (
      session.connectorId === state.connectorId &&
      (session.chapter ?? null) === (state.chapter ?? null)
    );
  }
  return (
    (session.season ?? null) === (state.season ?? null) &&
    (session.episode ?? null) === (state.episode ?? null)
  );
}

function freshSession(state: MediaState): TrackerSession {
  return {
    connectorId: state.connectorId,
    kind: state.kind,
    url: state.url,
    rawTitle: state.rawTitle,
    ...(state.season !== undefined ? { season: state.season } : {}),
    ...(state.episode !== undefined ? { episode: state.episode } : {}),
    ...(state.chapter !== undefined ? { chapter: state.chapter } : {}),
    bestProgress: state.progress,
    startedAt: state.capturedAt,
    lastSeenAt: state.capturedAt,
    scrobbled: false,
    lastProgress: state.progress,
    lastPaused: state.paused,
    ...(state.duration !== undefined ? { lastDuration: state.duration } : {}),
    watchedSeconds: 0,
    observedIntervals: [],
  };
}

function makeEvent(session: TrackerSession, state: MediaState): ScrobbleEvent {
  const createdAt = state.capturedAt;
  return {
    // The durable capture path assigns the reserved UUIDv7; step stays pure.
    id: '',
    ...(session.localReread ? { localReread: true } : {}),
    state,
    status: 'pending',
    attempts: 0,
    delivered: {},
    createdAt,
  };
}

/** Save exactly the reviewed changes, not stale values from the rest of the form. */
export async function saveThresholds(
  reviewed: ScrobbleThresholds,
  draft: ScrobbleThresholds,
): Promise<{ status: 'saved' | 'conflict'; thresholds: ScrobbleThresholds }> {
  const validation = validateThresholds(draft);
  if (!validation.valid) throw new Error(validation.error);
  const keys = [
    'videoThreshold',
    'minDurationSeconds',
    'readingThreshold',
    'readingDwellSeconds',
  ] as const;
  const changes = keys
    .filter((key) => draft[key] !== reviewed[key])
    .map((key) => ({ key, expected: reviewed[key], wanted: draft[key] }));
  if (!changes.length) return { status: 'saved', thresholds: await getThresholds() };
  // A realm-local fallback cannot protect two independently open Preferences tabs.
  if (typeof navigator === 'undefined' || typeof navigator.locks?.request !== 'function')
    throw new Error('Cross-tab locking is unavailable. No thresholds were saved.');
  let result: { status: 'saved' | 'conflict'; thresholds: ScrobbleThresholds } | undefined;
  await update('settings', (current) => {
    const latest = resolveThresholds(current?.thresholds);
    if (
      changes.some(
        ({ key, expected, wanted }) => latest[key] !== expected && latest[key] !== wanted,
      )
    ) {
      result = { status: 'conflict', thresholds: latest };
      return current ?? null;
    }
    const pending = changes.filter(({ key, wanted }) => latest[key] !== wanted);
    for (const { key, wanted } of pending) latest[key] = wanted;
    result = { status: 'saved', thresholds: latest };
    return pending.length ? { ...current, thresholds: latest } : (current ?? null);
  });
  return result!;
}
