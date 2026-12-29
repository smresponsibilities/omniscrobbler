export type MediaKind = 'movie' | 'show' | 'anime' | 'manga' | 'novel';

/** An explicit provider now-playing call, separate from completion history. */
export type NowPlayingPhase = 'start' | 'pause' | 'stop';

export interface NowPlayingAuthorization {
  accountId: string;
  stillAllowed: () => Promise<boolean>;
}

/** One occurrence-owned now-playing transition emitted by the tracker. */
export interface NowPlayingTransition {
  occurrenceId: string;
  phase: NowPlayingPhase;
  state: MediaState;
}

/** What the page currently shows. Emitted by a connector, ~every 10 s. */
export interface MediaState {
  connectorId: string; // 'generic-video', 'netflix', 'mangadex', ...
  kind: MediaKind;
  url: string;
  rawTitle: string; // exactly what the page said, never cleaned here
  season?: number;
  episode?: number; // source numbering may be fractional; provider mappings must be explicit
  chapter?: number; // reading: may be fractional, e.g. 12.5
  volume?: number;
  /** MangaDex series UUID from the reader's own title link. */
  mangaSeriesId?: string;
  year?: number;
  /** Reading: the author or byline the page names, when it names one (books, AO3). */
  creator?: string;
  /** video: seconds. reading: undefined. */
  position?: number;
  duration?: number;
  /** A recognized live player; no finite duration or completion fraction exists. */
  live?: boolean;
  /** Explicit paged-reader position; never inferred from scroll depth. */
  page?: number;
  /** Total pages in the current chapter when the reader shows a counter. */
  pages?: number;
  /** 0..1. video: position/duration. reading: scroll depth or page/pages. */
  progress: number;
  paused: boolean;
  capturedAt: number; // Date.now()
}

/** A decision that something was consumed. Produced by the tracker. */
export interface ScrobbleEvent {
  id: string; // idempotency key, see section 6
  state: MediaState;
  resolved?: ResolvedMedia;
  status: 'pending' | 'needs-confirmation' | 'queued' | 'sent' | 'failed';
  attempts: number;
  /** earliest wall-clock time the next delivery attempt is allowed (backoff / Retry-After) */
  nextAttemptAt?: number;
  lastError?: string;
  createdAt: number;
  /** per-backend delivery state, so a partial failure never re-sends to a backend that took it */
  delivered: Record<string, 'ok' | 'failed' | 'inflight' | 'uncertain' | undefined>;
  /** Frozen destination intent, until an explicit user retry expands it. */
  destinationIds?: string[];
  expandDestinations?: boolean;
  undoUntil?: number;
  backendRetry?: Record<
    string,
    {
      attempts: number;
      nextAttemptAt?: number;
      lastError?: string;
      claimedAt?: number;
      outcomeAt?: number;
    }
  >;
  /** Marked when the user edited position fields after delivery (CS-077). */
  corrected?: boolean;
  /** True only for a captured occurrence awaiting the resolver, not historical local-only rows. */
  resolutionPending?: boolean;
  /** Civil date typed into the local-only manual History form, not an observed timestamp. */
  manualDate?: string;
  /** Explicit local reread, never automatically resolved or delivered. */
  localReread?: boolean;
  /** Completed alternate release of a known canonical chapter, kept locally. */
  alternateRelease?: boolean;
  /** Missing-volume MangaDex match: ask about this occurrence before any title lookup. */
  releaseReview?: 'unreviewed' | 'kept-local' | 'review-match';
  /** Local playback/reading start, not a completed item or delivery request. */
  startedOnly?: boolean;
  /** User-entered title for explicit pre-delivery review; never treated as a provider ID. */
  reviewTitle?: string;
  /** Original unit evidence retained when the user maps a pending occurrence. */
  capturedUnit?: { season?: number; episode?: number; chapter?: number };
  /** Frozen per-destination episode numbering; local evidence remains unchanged. */
  destinationUnits?: Partial<
    Record<
      'trakt' | 'simkl' | 'anilist' | 'mal',
      { episode: number; season?: number; providerId: string }
    >
  >;
}

/** Canonical identity of the title, after resolution. */
export interface ResolvedMedia {
  kind: MediaKind;
  title: string; // cleaned, canonical
  synonyms?: string[];
  year?: number;
  ids: Partial<
    Record<
      // 'tvdb' is here because Trakt episode scrobbles and Simkl history entries both accept
      // one (ARCHITECTURE.md section 3a), and the dynamic connector can read it from JSON-LD.
      | 'tmdb'
      | 'imdb'
      | 'tvdb'
      | 'trakt'
      | 'simkl'
      | 'anilist'
      | 'mal'
      | 'kitsu'
      | 'mangadex'
      | 'neodb'
      | 'hardcover',
      string | number
    >
  >;
  confidence: number; // 0..1
  source: 'cache' | 'alias' | 'search' | 'user' | 'llm';
}

export interface Connector {
  id: string;
  kind: MediaKind;
  /** match patterns for the sites this connector claims */
  matches: string[];
  /** called on an interval by the content-script host; return null when nothing is playing */
  read(): MediaState | null;
}

/**
 * Current playback session of the tracker (storage key `session`, ARCHITECTURE.md
 * section 5). Persisted so an MV3 worker restart or a paused show survives anything.
 */
export interface TrackerSession {
  connectorId: string;
  kind: MediaKind;
  url: string;
  rawTitle: string;
  season?: number;
  episode?: number;
  chapter?: number;
  /** highest progress seen; backwards seeks never lower it */
  bestProgress: number;
  startedAt: number;
  lastSeenAt: number;
  /** one scrobble per session, ever */
  scrobbled: boolean;
  /** User suppressed this in-progress occurrence; no completion should be written. */
  cancelled?: boolean;
  occurrenceId?: string;
  tabId?: number;
  lastProgress?: number;
  lastPaused?: boolean;
  lastDuration?: number;
  watchedSeconds?: number;
  /** A trusted popup requested a fresh local reading occurrence. */
  rereadRequestedAt?: number;
  /** Browser identity or attested top-frame nonce; never a new permission. */
  nativeVideoDocument?: string;
  localReread?: boolean;
  /** Observed active reading time, excluding hidden/paused or missing heartbeats. */
  readingDwellMs?: number;
  /** Distinct paged-reader pages seen in this reading session, bounded. */
  observedPages?: number[];
  observedIntervals?: Array<[number, number]>;
}

export interface DeviceCodeInfo {
  user_code: string;
  verification_url: string;
}

export interface Backend {
  id: string; // 'trakt', 'anilist', ...
  supports: MediaKind[];
  /**
   * False for a destination that takes the event as it stands and needs no service ids — the
   * generic webhook. Every other adapter needs a resolved title, so the resolver only asks them
   * to search, and an event with no resolver is stored locally instead of being held for
   * confirmation the user could never answer.
   */
  needsResolution?: boolean;
  isConnected(): Promise<boolean>;
  connect(onUserCode?: (info: DeviceCodeInfo) => void, signal?: AbortSignal): Promise<void>;
  /** Local-only recovery must not call a provider even if its stored token is valid. */
  disconnect(options?: { localOnly?: boolean }): Promise<void>;
  search(
    query: string,
    kind: MediaKind,
    authorization?: NowPlayingAuthorization,
  ): Promise<ResolvedMedia[]>;
  scrobble(event: ScrobbleEvent): Promise<void>; // throws on failure; remote idempotency is not assumed
  /**
   * Opt-in ephemeral provider now-playing call for one occurrence. Never a
   * completion history write; the tracker already owns completion delivery.
   */
  nowPlaying?(
    event: ScrobbleEvent,
    phase: NowPlayingPhase,
    authorization?: NowPlayingAuthorization,
  ): Promise<void>;
}
