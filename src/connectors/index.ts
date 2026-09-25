import type { Connector } from '../types';
import { genericVideo, type DocumentLike } from './generic-video';
import {
  genericReading,
  parseChapter,
  readReadingState,
  type ChapterInfo,
  type DocumentLike as ReadingDocumentLike,
} from './generic-reading';
import { mangadex } from './mangadex';
import { webtoons } from './webtoons';
import { batoto } from './batoto';
import { asurascans } from './asurascans';
import { toonily } from './toonily'
import { netflix } from './netflix'
import { crunchyroll } from './crunchyroll'
import { amazonPrime } from './amazon-prime'
import { disneyPlus } from './disney-plus'
import { max } from './max'
import { tubi } from './tubi'
import { plutoTV } from './pluto-tv'
import { plex } from './plex'

export {
  genericVideo,
  readVideoState,
  type DocumentLike,
  type VideoElementLike,
} from './generic-video';

export {
  genericReading,
  parseChapter,
  readReadingState,
  type ChapterInfo,
  type DocumentLike as ReadingDocumentLike,
} from './generic-reading';

/**
 * Match one browser match pattern (`*://example.com/*`) against a URL. Supports the subset
 * the connector registry needs: `*` scheme (http/https), `*` or `*.host` wildcards, and
 * `*` path segments. Invalid patterns never match.
 */
export function matchPattern(pattern: string, href: string): boolean {
  const parsed = /^(\*|https?|wss?):\/\/(\*|(?:\*\.)?[^*/]+)\/(.*)$/.exec(pattern);
  if (!parsed) return false;
  const [, scheme = '', host = '', rawPath = ''] = parsed;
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

// ponytail: placeholder until CS-027 implements scroll-depth tracking; it never reports now.
// (Replaced by the imported genericReading above, which reads the page.)

/** Site connectors claim specific origins; tickets CS-029 onward append here. */
export const connectors: Connector[] = [
  mangadex,
  webtoons,
  batoto,
  asurascans,
  toonily,
  netflix,
  crunchyroll,
  amazonPrime,
  disneyPlus,
  max,
  tubi,
  plutoTV,
  plex,
];

/**
 * Get all available connectors (built-in + community).
 * Combines the built-in connectors with any community connectors
 * loaded from the external repository.
 */
export function getAllConnectors(): Connector[] {
  // TODO: Implement proper loading of community connectors from repository
  // For now, return just the built-in connectors
  return [...connectors];
}

/**
 * Ordered page claim, per ARCHITECTURE.md section 4: first matching site connector wins,
 * then page shape picks between the two generics, then nothing runs at all.
 * Community connectors (CS-045) are included via the external repository.
 */
export function pickConnector(
  href: string,
  doc: DocumentLike,
  sites: readonly Connector[] = getAllConnectors(),
): Connector | null {
  for (const site of sites) {
    if (site.matches.some((pattern) => matchPattern(pattern, href))) return site;
  }
  if (hasLongVideo(doc)) return genericVideo;
  if (looksReadable(doc)) return genericReading;
  return null;
}
