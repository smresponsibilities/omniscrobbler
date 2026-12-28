import type { Connector, MediaKind, MediaState } from '../types';
import { observedEpisode, observedSeason } from '../core/episode-evidence';
import { inheritPlayback, playbackOn } from '../core/playback-route';
import { renderedPlayerArea } from '../core/player-visual-evidence';
import { extractDocument } from '../core/extractors/cascade-engine';
import type { Provenance, Tier } from '../core/extractors/cascade-contract';
import { getExtraction, setExtraction } from '../core/extractors/provenance';

/**
 * The loose structural view of page elements the generic connectors need. Optional fields
 * cover the differences between element kinds (videos report playback, scripts report
 * text); everything optional is validated before use.
 */
export interface VideoElementLike {
  currentSrc?: string;
  duration?: number;
  currentTime?: number;
  paused?: boolean;
  seeking?: boolean;
  ended?: boolean;
  readyState?: number;
  textContent?: string | null;
  getAttribute?(name: string): string | null;
  getBoundingClientRect(): { width: number; height: number };
  checkVisibility?(options?: CheckVisibilityOptions): boolean;
}

export interface DocumentLike {
  readonly firstElementChild?: Element | null;
  title: string;
  querySelector(
    selectors: string,
  ): { getAttribute(name: string): string | null; textContent?: string | null } | null;
  querySelectorAll(selectors: string): ArrayLike<VideoElementLike>;
}

/** Keep conventional pages on the existing path. If there is no light-DOM player,
 * look at a bounded number of elements in the document and its exposed shadow roots.
 * Read only normal video element metadata, never frame documents, closed roots or media bytes.
 */
export function documentVideos(doc: DocumentLike): VideoElementLike[] {
  const direct = Array.from(doc.querySelectorAll('video'));
  if (direct.length || !doc.firstElementChild) return direct;
  const todo: Element[] = [doc.firstElementChild];
  const players: VideoElementLike[] = [];
  let visited = 0;
  while (todo.length) {
    // An incomplete scan cannot reliably choose which visible player is the main one.
    if (++visited > 2048) return [];
    const element = todo.pop()!;
    if (element.nextElementSibling) todo.push(element.nextElementSibling);
    if (element.localName === 'iframe' || element.localName === 'frame') continue;
    if (element.localName === 'video') {
      players.push(element as HTMLVideoElement);
      continue;
    }
    if (element.firstElementChild) todo.push(element.firstElementChild);
    const shadow = element.shadowRoot?.firstElementChild;
    if (shadow) todo.push(shadow);
  }
  return players;
}

/** JSON-LD types this connector treats as media, in schema.org vocabulary. */
const LD_MEDIA_TYPES = ['Movie', 'TVEpisode', 'VideoObject'];

interface JsonLdEntity {
  name?: unknown;
  '@type'?: unknown;
  episodeNumber?: unknown;
  seasonNumber?: unknown;
  partOfSeason?: { seasonNumber?: unknown };
  partOfSeries?: { name?: unknown };
}

function findJsonLdEntity(doc: DocumentLike): JsonLdEntity | null {
  const scripts = doc.querySelectorAll('script[type="application/ld+json"]');
  for (const script of Array.from(scripts)) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(script.textContent ?? '');
    } catch {
      continue; // broken block on an otherwise fine page; try the next one
    }
    const entity = searchJsonLd(parsed);
    if (entity) return entity;
  }
  return null;
}

function searchJsonLd(node: unknown): JsonLdEntity | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = searchJsonLd(child);
      if (hit) return hit;
    }
    return null;
  }
  if (!node || typeof node !== 'object') return null;
  const record = node as Record<string, unknown>;
  if (Array.isArray(record['@graph'])) {
    const hit = searchJsonLd(record['@graph']);
    if (hit) return hit;
  }
  const type = record['@type'];
  const types = Array.isArray(type) ? type : [type];
  if (LD_MEDIA_TYPES.some((t) => types.includes(t))) {
    return record as JsonLdEntity;
  }
  return null;
}

function getVideoDataAttr(video: VideoElementLike, name: string): string | undefined {
  const val = video.getAttribute?.(`data-${name}`);
  return typeof val === 'string' && val.length > 0 ? val : undefined;
}

/** A play request is not rendered playback. HAVE_FUTURE_DATA is readyState 3. */
function isPlaying(video: VideoElementLike): boolean {
  return (
    video.paused === false &&
    video.seeking !== true &&
    video.ended !== true &&
    (video.readyState === undefined || video.readyState >= 3)
  );
}

/**
 * Generic video fallback: read the largest visible player on the page. Title sources, in
 * order per ARCHITECTURE.md section 4: JSON-LD (`Movie`, `TVEpisode`, `VideoObject`),
 * Open Graph `og:title` + video meta, then `document.title`. Returns null when there is no visible
 * video, the duration is not finite, or it is shorter than 5 seconds. A dedicated adapter
 * may explicitly opt into live playback; this produces a start-only observation.
 */
export function readVideoState(
  doc: DocumentLike,
  url: string,
  now: number,
  allowLive = false,
): MediaState | null {
  if (!Number.isSafeInteger(now) || now < 0) return null;
  const visible = documentVideos(doc)
    .map((player) => ({
      player,
      area: renderedPlayerArea(player),
    }))
    .filter(({ area }) => area > 0)
    .sort((a, b) => b.area - a.area);
  const largest = visible[0];
  if (!largest) return null;
  const comparable = visible
    .filter(({ area }) => area >= largest.area * 0.8)
    .map(({ player }) => player);
  const video =
    comparable.find(
      (v) =>
        isPlaying(v) &&
        typeof v.duration === 'number' &&
        ((Number.isFinite(v.duration) && v.duration >= 5) ||
          (allowLive && v.duration === Infinity)) &&
        typeof v.currentTime === 'number' &&
        Number.isFinite(v.currentTime) &&
        v.currentTime >= 0,
    ) ?? largest.player;
  const { duration, currentTime } = video;
  const live = allowLive && duration === Infinity;
  if (
    typeof duration !== 'number' ||
    (!live && (!Number.isFinite(duration) || duration < 5)) ||
    typeof currentTime !== 'number' ||
    !Number.isFinite(currentTime) ||
    currentTime < 0
  ) {
    return null;
  }

  const ogTitle = doc.querySelector('meta[property="og:title"]')?.getAttribute?.('content') ?? null;
  const ogSeries =
    doc.querySelector('meta[property="og:video:series"]')?.getAttribute?.('content') ?? null;
  const ogSeason = observedSeason(
    doc.querySelector('meta[property="og:video:season"]')?.getAttribute?.('content'),
  );
  const ogEpisode = observedEpisode(
    doc.querySelector('meta[property="og:video:episode"]')?.getAttribute?.('content'),
  );
  const ogTag =
    doc.querySelector('meta[property="og:video:tag"]')?.getAttribute?.('content') ?? null;

  const entity = findJsonLdEntity(doc);
  const jsonLdEpisode = observedEpisode(entity?.episodeNumber);
  const jsonLdSeason = observedSeason(entity?.seasonNumber ?? entity?.partOfSeason?.seasonNumber);

  // Video element data-* attributes as a last resort
  const videoTitle = getVideoDataAttr(video, 'title');
  const videoSeason = observedSeason(getVideoDataAttr(video, 'season'));
  const videoEpisode = observedEpisode(getVideoDataAttr(video, 'episode'));
  const videoType = getVideoDataAttr(video, 'type');

  // Determine kind: JSON-LD type first, then og:video:tag, then data-type, then default to movie
  let kind: MediaState['kind'] = 'movie';
  if (
    (Array.isArray(entity?.['@type']) ? entity['@type'] : [entity?.['@type']]).includes(
      'TVEpisode',
    ) ||
    ogTag === 'episode' ||
    ogTag === 'series' ||
    videoType === 'episode'
  ) {
    kind = 'show';
  }

  // Build title: prefer JSON-LD name, then OG video series + episode, then OG title, then video data-title, then document.title
  let rawTitle = '';
  let tier: Tier = 1;
  if (typeof entity?.name === 'string' && entity.name.trim()) {
    rawTitle = entity.name;
  } else if (ogSeries && ogEpisode !== undefined) {
    rawTitle = `${ogSeries} - Episode ${ogEpisode}`;
  } else if (ogSeries && ogSeason !== undefined) {
    rawTitle = `${ogSeries} - Season ${ogSeason}`;
  } else if (ogSeries) {
    rawTitle = ogSeries;
  } else if (ogTitle) {
    rawTitle = ogTitle;
  } else if (videoTitle) {
    rawTitle = videoTitle;
    tier = 2;
  } else {
    rawTitle = doc.title;
    tier = 3;
  }

  // Legacy untyped metadata is admissible only after a real visible player is validated.
  const nativeTitle =
    typeof document !== 'undefined' && doc === (document as unknown as DocumentLike)
      ? navigator.mediaSession?.metadata?.title
      : undefined;
  let evidence: Provenance | undefined;
  const extraction = extractDocument(
    doc,
    {
      url,
      documentTitle: doc.title,
      selectorVersion: 1,
      selectors: ['h1[data-kind]'],
      ...(nativeTitle ? { mediaSession: { title: nativeTitle, kind } } : {}),
    },
    (value) => {
      evidence = value;
    },
    { title: rawTitle, kind, tierUsed: tier },
  );
  if (!extraction || !evidence) return null;
  rawTitle = extraction.title;
  if (extraction.kind === 'show') kind = 'show';

  // Season/episode: JSON-LD first, then OG video meta, then video data attributes
  const season = jsonLdSeason ?? ogSeason ?? videoSeason;
  const episode = jsonLdEpisode ?? ogEpisode ?? videoEpisode;

  const state: MediaState = {
    connectorId: 'generic-video',
    kind,
    url,
    rawTitle,
    ...(season !== undefined ? { season } : {}),
    ...(episode !== undefined ? { episode } : {}),
    position: currentTime,
    ...(live ? { live: true } : { duration }),
    progress: live ? 0 : Math.max(0, Math.min(1, currentTime / duration)),
    paused: !isPlaying(video),
    capturedAt: now,
  };
  return playbackOn(setExtraction(state, evidence), video);
}

// ponytail: reads only what HTML5 players expose directly; per-site quirks are fixed by
// small site connectors (CS-029 onward), never by growing this module.
export const genericVideo: Connector = {
  id: 'generic-video',
  kind: 'movie',
  matches: [],
  read() {
    return readVideoState(document as unknown as DocumentLike, location.href, Date.now());
  },
};

/**
 * Shared read for streaming site connectors (Netflix, Prime, Disney+, Crunchyroll, etc.).
 * Reads real HTML5 `<video>` playback so `progress`, `paused`, `position`, and `duration`
 * are accurate, while keeping the connector's default `kind` (e.g., `anime` on Crunchyroll)
 * unless JSON-LD specifically marks `TVEpisode`.
 */
export function readStreamingVideoState(
  connectorId: string,
  defaultKind: MediaKind,
  doc: DocumentLike,
  url: string,
  now: number,
): MediaState | null {
  const state = readVideoState(doc, url, now);
  if (!state) return null;
  const entity = findJsonLdEntity(doc);
  const type = Array.isArray(entity?.['@type'])
    ? entity['@type'].join(',')
    : typeof entity?.['@type'] === 'string'
      ? entity['@type']
      : '';
  const kind: MediaKind =
    defaultKind === 'anime'
      ? 'anime'
      : type.includes('TVEpisode') || state.kind === 'show'
        ? 'show'
        : defaultKind;
  const result = inheritPlayback(state, { ...state, connectorId, kind });
  const evidence = getExtraction(state);
  return evidence ? setExtraction(result, evidence) : result;
}
