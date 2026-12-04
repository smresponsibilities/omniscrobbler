import { get, update } from './storage';
import { scrobbleEventId } from './id';
import { getCorrection } from './confirmation';
import type { MediaState, ScrobbleEvent, TrackerSession } from '../types';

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
      !Number.isNaN(custom.videoThreshold) &&
      custom.videoThreshold >= 0 &&
      custom.videoThreshold <= 1
        ? custom.videoThreshold
        : DEFAULT_THRESHOLDS.videoThreshold,
    minDurationSeconds:
      typeof custom?.minDurationSeconds === 'number' &&
      !Number.isNaN(custom.minDurationSeconds) &&
      custom.minDurationSeconds > 0
        ? custom.minDurationSeconds
        : DEFAULT_THRESHOLDS.minDurationSeconds,
    readingThreshold:
      typeof custom?.readingThreshold === 'number' &&
      !Number.isNaN(custom.readingThreshold) &&
      custom.readingThreshold >= 0 &&
      custom.readingThreshold <= 1
        ? custom.readingThreshold
        : DEFAULT_THRESHOLDS.readingThreshold,
    readingDwellSeconds:
      typeof custom?.readingDwellSeconds === 'number' &&
      !Number.isNaN(custom.readingDwellSeconds) &&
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
      Number.isNaN(input.videoThreshold) ||
      input.videoThreshold < 0 ||
      input.videoThreshold > 1
    ) {
      return { valid: false, error: 'Video threshold must be between 0 and 1' };
    }
  }
  if (input.minDurationSeconds !== undefined) {
    if (
      typeof input.minDurationSeconds !== 'number' ||
      Number.isNaN(input.minDurationSeconds) ||
      input.minDurationSeconds <= 0
    ) {
      return { valid: false, error: 'Minimum duration must be positive seconds' };
    }
  }
  if (input.readingThreshold !== undefined) {
    if (
      typeof input.readingThreshold !== 'number' ||
      Number.isNaN(input.readingThreshold) ||
      input.readingThreshold < 0 ||
      input.readingThreshold > 1
    ) {
      return { valid: false, error: 'Reading threshold must be between 0 and 1' };
    }
  }
  if (input.readingDwellSeconds !== undefined) {
    if (
      typeof input.readingDwellSeconds !== 'number' ||
      Number.isNaN(input.readingDwellSeconds) ||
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

/**
 * Turn one heartbeat into at most one scrobble decision, per ARCHITECTURE.md section 5.
 * The session lives in storage under `session`, never in a module variable, so an MV3
 * worker restart resumes instead of restarting.
 * Note: the five-minute abandonment rule needs no state transition here. Abandonment
 * keeps accumulated progress ("a resumed session continues rather than restarts"), which
 * is exactly what this code does for every gap; only a title or episode change ends a
 * session.
 */
export async function trackHeartbeat(state: MediaState): Promise<ScrobbleEvent | null> {
  const correction = await getCorrection(state.rawTitle);
  if (correction) {
    state = {
      ...state,
      ...(correction.season !== undefined ? { season: correction.season } : {}),
      ...(correction.episode !== undefined ? { episode: correction.episode } : {}),
      ...(correction.chapter !== undefined ? { chapter: correction.chapter } : {}),
    };
  }
  const thresholds = await getThresholds();
  // Held in an object because the storage callback runs later: a plain `let` would be narrowed by
  // the compiler to its initial value, and TypeScript cannot see the assignment inside the closure.
  const produced: { event: ScrobbleEvent | null } = { event: null };
  await update('session', (current) => {
    const next = step(current ?? undefined, state, thresholds);
    produced.event = next.event;
    return next.session;
  });

  const event = produced.event;
  if (!event) return null;
  // CS-009: the id is the digest over the captured identity, so the same completed watch
  // collapses to one event for the rest of the UTC day and a retry is a no-op downstream.
  // Stamped here, after the storage write, because `crypto.subtle.digest` is async and `step`
  // is pure and synchronous.
  event.id = await scrobbleEventId(
    {
      kind: event.state.kind,
      title: event.state.rawTitle,
      season: event.state.season,
      episode: event.state.episode,
      chapter: event.state.chapter,
    },
    event.createdAt,
  );
  return event;
}

/**
 * Pure transition so every rule is table-testable without storage. Returns the session to
 * persist (null clears it) and the event, if any, to record.
 */
export function step(
  previous: TrackerSession | undefined,
  state: MediaState,
  thresholds: ScrobbleThresholds = DEFAULT_THRESHOLDS,
): { session: TrackerSession | null; event: ScrobbleEvent | null } {
  // Video content must have a valid finite duration >= minDurationSeconds; reading has no
  // duration field (progress is scroll depth 0..1).
  const isReading = state.kind === 'novel' || state.kind === 'manga';

  if (!isReading) {
    const durationValid =
      typeof state.duration === 'number' &&
      Number.isFinite(state.duration) &&
      state.duration >= thresholds.minDurationSeconds;
    // Trailers, live streams and previews never open or disturb a session.
    if (!durationValid) return { session: previous ?? null, event: null };
  }

  // Forward chapter navigation completes the chapter that was left, not the new one.
  // Start the new chapter independently even if the previous chapter was already recorded.
  if (
    isReading &&
    previous &&
    previous.kind === state.kind &&
    previous.connectorId === state.connectorId &&
    previous.rawTitle === state.rawTitle &&
    previous.chapter !== undefined &&
    state.chapter !== undefined &&
    state.chapter > previous.chapter &&
    !previous.scrobbled
  ) {
    const session = state.paused || state.progress <= 0 ? null : freshSession(state);
    const completed: MediaState = {
      ...state,
      url: previous.url,
      chapter: previous.chapter,
      progress: previous.bestProgress,
      paused: false,
    };
    return { session, event: makeEvent(previous, completed) };
  }

  const continuing = previous !== undefined && sameIdentity(previous, state);
  // A session opens only on active playback; a paused or idle beat also closes out a
  // title change instead of opening the new identity half-watched.
  if (!continuing && (state.paused || state.progress <= 0)) {
    return { session: null, event: null };
  }

  const prior: TrackerSession = previous && continuing ? previous : freshSession(state);

  const session: TrackerSession = {
    ...prior,
    connectorId: state.connectorId,
    kind: state.kind,
    url: state.url,
    ...(state.chapter !== undefined ? { chapter: state.chapter } : {}),
    bestProgress: Math.max(prior.bestProgress, state.progress),
    lastSeenAt: state.capturedAt,
  };

  if (session.scrobbled) return { session, event: null };

  if (isReading) {
    return shouldScrobbleForReading(session, state, thresholds);
  }

  if (session.bestProgress >= thresholds.videoThreshold || state.progress >= END_EPSILON) {
    session.scrobbled = true;
    return { session, event: makeEvent(session, state) };
  }
  return { session, event: null };
}

/** Reading: scrobble on sufficient dwell and progress, or on reaching the end. */
function shouldScrobbleForReading(
  session: TrackerSession,
  state: MediaState,
  thresholds: ScrobbleThresholds = DEFAULT_THRESHOLDS,
): { session: TrackerSession; event: ScrobbleEvent | null } {
  // Also scrobble on reaching end of a chapter.
  const reachedEnd = state.progress >= END_EPSILON;

  const dwell = state.capturedAt - session.startedAt;
  if (
    dwell >= thresholds.readingDwellSeconds * 1000 &&
    state.progress >= thresholds.readingThreshold
  ) {
    session.scrobbled = true;
    return { session, event: makeEvent(session, state) };
  }

  if (reachedEnd) {
    session.scrobbled = true;
    return { session, event: makeEvent(session, state) };
  }

  return { session, event: null };
}

function sameIdentity(session: TrackerSession, state: MediaState): boolean {
  if (session.kind !== state.kind || session.rawTitle !== state.rawTitle) return false;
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
  };
}

function makeEvent(session: TrackerSession, state: MediaState): ScrobbleEvent {
  const createdAt = state.capturedAt;
  return {
    // Filled in by `trackHeartbeat` from the CS-009 digest; `step` is pure and cannot await it.
    id: '',
    state,
    status: 'pending',
    attempts: 0,
    delivered: {},
    createdAt,
  };
}

/** Replace thresholds without clobbering other preferences. */
export async function saveThresholds(thresholds: ScrobbleThresholds): Promise<void> {
  await update('settings', (current) => ({ ...current, thresholds }));
}
