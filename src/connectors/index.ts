import type { Connector, MediaState } from '../types';

/** The slice of the DOM the connector host and generic connectors need to read a page. */
export interface VideoElementLike {
  duration?: number;
  currentTime?: number;
  paused?: boolean;
  getBoundingClientRect(): { width: number; height: number };
}

export interface DocumentLike {
  title: string;
  querySelector(selectors: string): { getAttribute(name: string): string | null } | null;
  querySelectorAll(selectors: string): ArrayLike<VideoElementLike>;
}

/**
 * Match one browser match pattern (`*://example.com/*`) against a URL. Supports the subset
 * the connector registry needs: `*` scheme (http/https), `*` or `*.host` wildcards, and
 * `*` path segments. Invalid patterns never match.
 */
export function matchPattern(pattern: string, href: string): boolean {
  const parsed = /^(\*|https?|wss?):\/\/(\*|(?:\*\.)?[^*/]+)\/(.*)$/.exec(pattern);
  if (!parsed) return false;
  const [, scheme, host, rawPath] = parsed;
  const schemeRe = scheme === '*' ? 'https?' : scheme;
  let hostRe: string;
  if (host === '*') {
    hostRe = '[^/]+';
  } else if (host.startsWith('*.')) {
    hostRe = `([^/]+\\.)?${escapeRegExp(host.slice(2))}`;
  } else {
    hostRe = escapeRegExp(host);
  }
  // '*' in the path becomes '.*'; everything else is literal.
  const pathRe = escapeRegExp(rawPath || '*').replace(/\\\*/g, '.*');
  return new RegExp(`^${schemeRe}://${hostRe}/${pathRe}$`).test(href);
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** A video long enough to be content rather than an ad or preview: finite and >= 60 s. */
export function hasLongVideo(doc: DocumentLike): boolean {
  return Array.from(doc.querySelectorAll('video')).some(
    (v) => typeof v.duration === 'number' && Number.isFinite(v.duration) && v.duration >= 60,
  );
}

// ponytail: crude reader-page guess (several paragraphs or several images); CS-027 replaces
// this with real main-content-column detection.
export function looksReadable(doc: DocumentLike): boolean {
  return (
    countSelectors(doc, 'p') >= 3 || //
    countSelectors(doc, 'img') >= 5
  );
}

function countSelectors(doc: DocumentLike, selectors: string): number {
  return Array.from(doc.querySelectorAll(selectors)).length;
}

/**
 * Generic video fallback: read the largest visible player on the page. Title comes from
 * Open Graph metadata, then document.title.
 */
// ponytail: minimal reader so CS-006's heartbeat acceptance works end to end; JSON-LD
// titles, season/episode extraction and fixture tests arrive with CS-007.
export function readVideoState(doc: DocumentLike, url: string, now: number): MediaState | null {
  const visible = Array.from(doc.querySelectorAll('video')).filter((v) => {
    const rect = v.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  });
  if (visible.length === 0) return null;
  visible.sort((a, b) => rectArea(b) - rectArea(a));
  const video = visible[0];
  const { duration, currentTime } = video;
  if (
    typeof duration !== 'number' ||
    !Number.isFinite(duration) ||
    duration < 60 ||
    typeof currentTime !== 'number'
  ) {
    return null;
  }
  const ogTitle = doc.querySelector('meta[property="og:title"]')?.getAttribute('content') ?? null;
  return {
    connectorId: 'generic-video',
    kind: 'movie',
    url,
    rawTitle: ogTitle ?? doc.title,
    position: currentTime,
    duration,
    progress: duration > 0 ? currentTime / duration : 0,
    paused: video.paused ?? true,
    capturedAt: now,
  };
}

function rectArea(el: { getBoundingClientRect(): { width: number; height: number } }): number {
  const rect = el.getBoundingClientRect();
  return rect.width * rect.height;
}

export const genericVideo: Connector = {
  id: 'generic-video',
  kind: 'movie',
  matches: [],
  read() {
    return readVideoState(document as unknown as DocumentLike, location.href, Date.now());
  },
};

// ponytail: placeholder until CS-027 implements scroll-depth tracking; it never reports now.
export const genericReading: Connector = {
  id: 'generic-reading',
  kind: 'novel',
  matches: [],
  read: () => null,
};

/** Site connectors claim specific origins; tickets CS-029 onward append here. */
export const connectors: Connector[] = [];

/**
 * Ordered page claim, per ARCHITECTURE.md section 4: first matching site connector wins,
 * then page shape picks between the two generics, then nothing runs at all.
 */
export function pickConnector(
  href: string,
  doc: DocumentLike,
  sites: readonly Connector[] = connectors,
): Connector | null {
  for (const site of sites) {
    if (site.matches.some((pattern) => matchPattern(pattern, href))) return site;
  }
  if (hasLongVideo(doc)) return genericVideo;
  if (looksReadable(doc)) return genericReading;
  return null;
}
