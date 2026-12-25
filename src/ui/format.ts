import type { MediaKind, MediaState, ScrobbleEvent } from '../types';
import { catalogSiteForUrl } from '../core/site-catalog';

/**
 * Display formatting shared by the popup and the options page. Everything here is pure so
 * the components stay markup-only and the wording stays identical in both surfaces.
 */

/** Clamp a 0..1 progress value to a whole percent. NaN (a half-read player) reads as 0%. */
export function formatPercent(progress: number): string {
  if (!Number.isFinite(progress)) return '0%';
  const clamped = Math.min(1, Math.max(0, progress));
  return `${Math.round(clamped * 100)}%`;
}

/** Seconds to a compact "45s" / "10m" / "1h 24m". Empty when the duration is unusable. */
export function formatDuration(seconds?: number): string {
  if (seconds === undefined || !Number.isFinite(seconds) || seconds < 0) return '';
  const total = Math.floor(seconds);
  if (total < 60) return `${total}s`;
  if (total < 3600) return `${Math.floor(total / 60)}m`;
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  return minutes === 0 ? `${hours}h` : `${hours}h ${minutes}m`;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * "just now", "5 min ago", "3 h ago", "2 d ago", then an absolute date past a week. A
 * timestamp in the future (clock skew between the writer and this page) reads as "just now"
 * rather than as a negative age.
 */
export function formatRelativeTime(at: number, now: number = Date.now()): string {
  const elapsed = now - at;
  if (elapsed < MINUTE) return 'just now';
  if (elapsed < HOUR) return `${Math.floor(elapsed / MINUTE)} min ago`;
  if (elapsed < DAY) return `${Math.floor(elapsed / HOUR)} h ago`;
  if (elapsed < 7 * DAY) return `${Math.floor(elapsed / DAY)} d ago`;
  return new Date(at).toLocaleDateString();
}

type LabeledState = Pick<MediaState, 'kind'> &
  Partial<Pick<MediaState, 'season' | 'episode' | 'chapter' | 'volume'>>;

/**
 * The one-line "where in the series am I" badge: "S2E5" for episodes, "Chapter 12.5" for
 * reading, optionally prefixed with a volume. Null when the kind has no position to name.
 */
export function mediaLabel(state: LabeledState): string | null {
  if (state.episode !== undefined) {
    return state.season === undefined ? `Ep ${state.episode}` : `S${state.season}E${state.episode}`;
  }
  if (state.chapter !== undefined) {
    const chapter = `Chapter ${state.chapter}`;
    return state.volume !== undefined ? `Vol ${state.volume} · ${chapter}` : chapter;
  }
  return null;
}

const KIND_LABELS: Record<MediaKind, string> = {
  movie: 'Movie',
  show: 'Series',
  anime: 'Anime',
  manga: 'Manga',
  novel: 'Novel',
};

export function kindLabel(kind: MediaKind): string {
  return KIND_LABELS[kind];
}

type CoverState = Pick<MediaState, 'kind' | 'connectorId'> &
  Partial<Pick<MediaState, 'episode' | 'chapter' | 'url'>>;

export function displayKind(state: CoverState): string {
  if (state.kind !== 'movie') return kindLabel(state.kind);
  const category = state.url ? catalogSiteForUrl(state.url)?.category : undefined;
  if (category === 'movies-tv') return 'Movie';
  if (
    category === 'video-platforms' ||
    state.connectorId === 'youtube' ||
    state.connectorId === 'generic-video'
  ) {
    return 'Video';
  }
  return 'Movie';
}

export function coverStamp(state: CoverState): string {
  if (state.kind === 'manga' || state.kind === 'novel') {
    return state.chapter === undefined ? kindLabel(state.kind) : `Ch ${state.chapter}`;
  }
  if (state.episode !== undefined) return `Ep ${state.episode}`;
  const label = displayKind(state);
  return label === 'Movie' ? 'Film' : label;
}

/** Prefer an explicit local user correction while retaining the captured raw title. */
export function eventDisplayTitle(event: ScrobbleEvent): string {
  return (event.corrected || event.reviewTitle) && event.resolved?.source === 'user'
    ? event.resolved.title
    : (event.reviewTitle ?? event.state.rawTitle);
}

const STATUS_LABELS: Record<ScrobbleEvent['status'], string> = {
  pending: 'Pending',
  'needs-confirmation': 'Needs review',
  queued: 'Queued',
  sent: 'Sent',
  failed: 'Failed',
};

export function statusLabel(status: ScrobbleEvent['status']): string {
  return STATUS_LABELS[status];
}

/** Pending is a storage status, not necessarily an outstanding remote delivery. */
export function localRecordStatus(
  event: Pick<
    ScrobbleEvent,
    'status' | 'startedOnly' | 'resolutionPending' | 'releaseReview' | 'alternateRelease'
  >,
): string {
  if (event.startedOnly) return 'Started';
  if (event.status === 'pending' && event.alternateRelease) return 'Alternate release · local';
  if (event.status === 'pending' && event.releaseReview === 'kept-local') return 'Kept local';
  if (event.status === 'pending') return event.resolutionPending ? 'Processing' : 'Local';
  return statusLabel(event.status);
}

/** Reopening is user initiated. Only known timestamp support changes the source URL. */
export function resumeSource(event: ScrobbleEvent): string | undefined {
  try {
    const url = new URL(event.state.url);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
      return undefined;
    const position = event.state.position;
    if (
      event.startedOnly &&
      event.state.connectorId === 'youtube' &&
      ['youtube.com', 'www.youtube.com', 'm.youtube.com'].includes(url.hostname) &&
      url.pathname === '/watch' &&
      url.searchParams.get('v') &&
      typeof position === 'number' &&
      Number.isFinite(position) &&
      position > 0
    ) {
      url.searchParams.set('t', String(Math.floor(position)));
    }
    if (
      event.startedOnly &&
      !event.state.live &&
      typeof position === 'number' &&
      Number.isFinite(position) &&
      position > 0 &&
      url.protocol === 'https:'
    ) {
      const seconds = Math.floor(position);
      const time =
        Math.floor(seconds / 3600) +
        'h' +
        Math.floor((seconds % 3600) / 60) +
        'm' +
        (seconds % 60) +
        's';
      if (
        (['vimeo.com', 'www.vimeo.com'].includes(url.hostname) &&
          /^\/\d+\/?$/.test(url.pathname)) ||
        (url.hostname === 'player.vimeo.com' && /^\/video\/\d+\/?$/.test(url.pathname))
      ) {
        // Keep unlisted/private query parameters and unrelated fragment parameters.
        const fragment = new URLSearchParams(url.hash.slice(1));
        fragment.set('t', time);
        url.hash = fragment.toString();
      } else if (
        ['twitch.tv', 'www.twitch.tv', 'm.twitch.tv'].includes(url.hostname) &&
        /^\/videos\/\d+\/?$/.test(url.pathname)
      ) {
        url.searchParams.set('t', time);
      }
    }
    return url.href;
  } catch {
    return undefined;
  }
}

/** Raw errors remain in local diagnostics; expose a concise next action in History. */
export function deliveryHelp(error: string): string {
  if (error === 'ambiguous-id') return 'More than one match. Review the title in the popup.';
  if (error === 'destination-unit-conflict')
    return 'Episode numbering needs review. No delivery was queued.';
  if (error === 'destination-unit-season-unmapped')
    return 'A destination needs a whole season number. Review the captured episode before sending.';
  if (error === 'destination-unit-unmapped')
    return 'Map the captured episode to a positive whole number before delivery.';
  if (/consent|data transmission|permission/i.test(error)) {
    return 'Check the required permissions in Accounts or Sites.';
  }
  if (/\b401\b|unauthorized|expired token|authentication/i.test(error)) {
    return 'Reconnect the affected account before retrying.';
  }
  if (/\b429\b|rate limit/i.test(error)) return 'Service rate limit. Try again later.';
  if (/uncertain|interrupted|inflight/i.test(error)) {
    return 'Delivery may have succeeded. Review the receipt in Accounts before retrying.';
  }
  if (/network|timeout|offline|failed to fetch/i.test(error)) {
    return 'Connection failed. Check the network and delivery status in Accounts.';
  }
  return 'Delivery needs attention. Check the affected account and receipt details.';
}
