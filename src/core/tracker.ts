import { update } from './storage';
import { scrobbleEventId } from './id';
import type { MediaState, ScrobbleEvent, TrackerSession } from '../types';

const SCROBBLE_THRESHOLD = 0.8;
/** "the player reaches the end": progress within a rounding step of 1. */
const END_EPSILON = 0.999;
const MIN_DURATION_SECONDS = 60;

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
  // Held in an object because the storage callback runs later: a plain `let` would be narrowed by
  // the compiler to its initial value, and TypeScript cannot see the assignment inside the closure.
  const produced: { event: ScrobbleEvent | null } = { event: null };
  await update('session', (current) => {
    const next = step(current ?? undefined, state);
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
function step(
  previous: TrackerSession | undefined,
  state: MediaState,
): { session: TrackerSession | null; event: ScrobbleEvent | null } {
  // Video content must have a valid finite duration >= 60s; reading has no
  // duration field (progress is scroll depth 0..1).
  const isReading = state.kind === 'novel' || state.kind === 'manga';

  if (!isReading) {
    const durationValid =
      typeof state.duration === 'number' &&
      Number.isFinite(state.duration) &&
      state.duration >= MIN_DURATION_SECONDS;
    // Trailers, live streams and previews never open or disturb a session.
    if (!durationValid) return { session: previous ?? null, event: null };
  }

  const continuing = previous !== undefined && sameIdentity(previous, state);
  // A session opens only on active playback; a paused or idle beat also closes out a
  // title change instead of opening the new identity half-watched.
  if (!continuing && (state.paused || state.progress <= 0)) {
    return { session: null, event: null };
  }

  const prior: TrackerSession = previous && continuing ? previous : freshSession(state);

  // Detect chapter change before we overwrite session.chapter with the new value
  const chapterChanged =
    isReading &&
    state.chapter !== undefined &&
    prior.chapter !== undefined &&
    prior.chapter !== state.chapter;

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
    return shouldScrobbleForReading(session, state, chapterChanged);
  }

  if (session.bestProgress >= SCROBBLE_THRESHOLD || state.progress >= END_EPSILON) {
    session.scrobbled = true;
    return { session, event: makeEvent(session, state) };
  }
  return { session, event: null };
}

/** Reading: scrobble on chapter change for same title, OR on dwell >= 30s AND progress >= 0.9. */
function shouldScrobbleForReading(
  session: TrackerSession,
  state: MediaState,
  chapterChanged: boolean,
): { session: TrackerSession; event: ScrobbleEvent | null } {
  // Also scrobble on reaching end of a chapter.
  const reachedEnd = state.progress >= END_EPSILON;

  if (chapterChanged) {
    session.scrobbled = true;
    return { session, event: makeEvent(session, state) };
  }

  const dwell = state.capturedAt - session.startedAt;
  if (dwell >= 30_000 && state.progress >= 0.9) {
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
  if (session.rawTitle !== state.rawTitle) return false;
  // For reading content (novel/manga), chapter changes are part of the same
  // reading session — the chapter change itself triggers the scrobble.
  if (state.kind === 'novel' || state.kind === 'manga') {
    return true;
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
