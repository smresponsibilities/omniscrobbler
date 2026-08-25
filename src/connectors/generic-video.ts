import type { Connector, MediaState } from '../types';

/**
 * The loose structural view of page elements the generic connectors need. Optional fields
 * cover the differences between element kinds (videos report playback, scripts report
 * text); everything optional is validated before use.
 */
export interface VideoElementLike {
  duration?: number;
  currentTime?: number;
  paused?: boolean;
  textContent?: string | null;
  getAttribute?(name: string): string | null;
  getBoundingClientRect(): { width: number; height: number };
}

export interface DocumentLike {
  title: string;
  querySelector(selectors: string): { getAttribute(name: string): string | null } | null;
  querySelectorAll(selectors: string): ArrayLike<VideoElementLike>;
}

/** JSON-LD types this connector treats as media, in schema.org vocabulary. */
const LD_MEDIA_TYPES = ['Movie', 'TVEpisode', 'VideoObject'];

interface JsonLdEntity {
  name?: unknown;
  '@type'?: unknown;
  episodeNumber?: unknown;
  partOfSeason?: { seasonNumber?: unknown };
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
  if (typeof type === 'string' && LD_MEDIA_TYPES.some((t) => types.includes(t))) {
    return record as JsonLdEntity;
  }
  return null;
}

function toCount(value: unknown): number | undefined {
  const n = typeof value === 'string' ? Number(value) : value;
  return typeof n === 'number' && Number.isInteger(n) && n > 0 ? n : undefined;
}

/**
 * Generic video fallback: read the largest visible player on the page. Title sources, in
 * order per ARCHITECTURE.md section 4: JSON-LD (`Movie`, `TVEpisode`, `VideoObject`),
 * Open Graph `og:title`, then `document.title`. Returns null when there is no visible
 * video, the duration is not finite, or it is shorter than 60 seconds.
 */
export function readVideoState(doc: DocumentLike, url: string, now: number): MediaState | null {
  const visible = Array.from(doc.querySelectorAll('video')).filter((v) => {
    const rect = v.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  });
  if (visible.length === 0) return null;
  visible.sort((a, b) => rectArea(b) - rectArea(a));
  const video = visible[0];
  if (!video) return null;
  const { duration, currentTime } = video;
  if (
    typeof duration !== 'number' ||
    !Number.isFinite(duration) ||
    duration < 60 ||
    typeof currentTime !== 'number'
  ) {
    return null;
  }

  const ogTitle = doc.querySelector('meta[property="og:title"]')?.getAttribute?.('content') ?? null;
  const entity = findJsonLdEntity(doc);
  const episode = toCount(entity?.episodeNumber);
  const season = toCount(entity?.partOfSeason?.seasonNumber);

  return {
    connectorId: 'generic-video',
    // A TVEpisode page describes a show episode; everything else reads as a movie.
    kind: entity?.['@type'] === 'TVEpisode' ? 'show' : 'movie',
    url,
    rawTitle: typeof entity?.name === 'string' ? entity.name : (ogTitle ?? doc.title),
    ...(season !== undefined ? { season } : {}),
    ...(episode !== undefined ? { episode } : {}),
    position: currentTime,
    duration,
    progress: duration > 0 ? currentTime / duration : 0,
    paused: video.paused ?? true,
    capturedAt: now,
  };
}

function rectArea(el: VideoElementLike): number {
  const rect = el.getBoundingClientRect();
  return rect.width * rect.height;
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
