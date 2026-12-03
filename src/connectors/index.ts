import type { Connector } from '../types';
import { genericVideo, type DocumentLike } from './generic-video';
import { genericReading } from './generic-reading';
import { mangadex } from './mangadex';
import { webtoons } from './webtoons';
import { batoto } from './batoto';
import { asurascans } from './asurascans';
import { toonily } from './toonily';
import { netflix } from './netflix';
import { crunchyroll } from './crunchyroll';
import { amazonPrime } from './amazon-prime';
import { disneyPlus } from './disney-plus';
import { max } from './max';
import { tubi } from './tubi';
import { plutoTV } from './pluto-tv';
import { plex } from './plex';
import { youtube } from './youtube';
import { ao3 } from './ao3';
import { royalRoad } from './royal-road';
import { dynamic } from './dynamic';
import { bookTemplate, isBookPage } from './book-template';
import { isMadaraTheme, madara } from './madara';
import { isDooPlayTheme, dooplay } from './dooplay';
import { isPsyPlayTheme, psyplay } from './psyplay';
import { logDecision } from '../core/logger';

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
    hostRe = `([^/]+\\.)?${escapeRegExp(host.slice(2))}(?::\\d+)?`;
  } else {
    // Chrome origin patterns omit ports; allow any port when matching URLs like 127.0.0.1:8123.
    const hasPort = /:\d+$/.test(host);
    hostRe = hasPort ? escapeRegExp(host) : `${escapeRegExp(host)}(?::\\d+)?`;
  }
  // '*' in the path becomes '.*'; everything else is literal.
  const pathRe = escapeRegExp(rawPath || '*').replace(/\\\*/g, '.*');
  return new RegExp(`^${schemeRe}://${hostRe}/${pathRe}$`).test(href);
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** A video long enough to ignore tiny UI loops (< 5 s); tracker applies minDurationSeconds. */
export function hasLongVideo(doc: DocumentLike): boolean {
  return Array.from(doc.querySelectorAll('video')).some(
    (v) => typeof v.duration === 'number' && Number.isFinite(v.duration) && v.duration >= 5,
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

/**
 * Site connectors claim specific origins. The array order is the claim order: the first entry
 * whose `matches` fits `location.href` wins, so a specific connector must come before a broad
 * one. `dynamic` is last for exactly that reason, since it re-claims several hundred domains
 * that the entries above it already own. The "connector registry" tests in `index.test.ts` hold
 * both rules.
 */
export const connectors: Connector[] = [
  mangadex,
  webtoons,
  batoto,
  asurascans,
  toonily,
  ao3,
  royalRoad,
  netflix,
  crunchyroll,
  amazonPrime,
  disneyPlus,
  max,
  tubi,
  plutoTV,
  plex,
  youtube,
  dynamic,
];

import { getActiveRepository, verifySignature } from '../core/community-connector-repository';
import { createCommunityConnectors } from '../core/community-connector';

/**
 * Get all available connectors (built-in + verified community connectors).
 * Combines built-in connectors with verified connectors loaded from
 * the active community repository.
 */
export function getAllConnectors(): Connector[] {
  const repo = getActiveRepository();
  if (repo && repo.enabled && repo.connectors.length > 0) {
    const validDefs = repo.connectors.filter(
      (c) => Boolean(c.signature) && verifySignature(repo, c.id, c.signature!),
    );
    return [...connectors, ...createCommunityConnectors(validDefs)];
  }
  return [...connectors];
}

/**
 * Connectors that carry no match patterns because the sites running their theme change domain
 * constantly: Madara, DooPlay and PsyPlay. They are reached by probing for the theme's own global
 * object instead of an origin, after pattern matching so a named site connector still wins, and
 * before the generic fallbacks so a page carrying no theme is unchanged (CS-061).
 *
 * `book-template` is absent on purpose: it is a placeholder whose `read()` only ever returns null,
 * and `mangastream` is absent because its `read()` is the generic reading read with a different id,
 * so those pages are already covered without it.
 */
const THEME_TEMPLATES: ReadonlyArray<{
  connector: Connector;
  detects: (globals: Record<string, unknown>, doc: DocumentLike) => boolean;
}> = [
  { connector: madara, detects: isMadaraTheme },
  { connector: dooplay, detects: isDooPlayTheme },
  { connector: psyplay, detects: isPsyPlayTheme },
];

/** Ids of the connectors reached by `THEME_TEMPLATES`, for the registry test's accounting. */
export const themeTemplateIds: readonly string[] = THEME_TEMPLATES.map(
  (template) => template.connector.id,
);

/**
 * Connectors reached by a signal in the document rather than in a global object or a match
 * pattern. A book page announces itself in its metadata (schema.org `Book` JSON-LD or
 * `og:type=books.book`), which `window` cannot show, so the probe takes the document instead.
 * Runs after the site patterns and the theme globals, and before the generic fallbacks.
 */
const DOCUMENT_TEMPLATES: ReadonlyArray<{
  connector: Connector;
  detects: (doc: DocumentLike) => boolean;
}> = [{ connector: bookTemplate, detects: isBookPage }];

/** Ids of the connectors reached by `DOCUMENT_TEMPLATES`, for the registry test's accounting. */
export const documentTemplateIds: readonly string[] = DOCUMENT_TEMPLATES.map(
  (template) => template.connector.id,
);

/**
 * Ordered page claim, per ARCHITECTURE.md section 4: first matching site connector wins, then a
 * CMS theme announces itself, then page shape picks between the two generics, then nothing runs at
 * all. `globals` is the page's `window`; it exists as a parameter so the probe is testable.
 * Community connectors (CS-045) are included via the external repository.
 */
export function pickConnector(
  href: string,
  doc: DocumentLike,
  sites: readonly Connector[] = getAllConnectors(),
  globals: Record<string, unknown> = {},
): Connector | null {
  for (const site of sites) {
    if (site.matches.some((pattern) => matchPattern(pattern, href))) {
      void logDecision({
        level: 'debug',
        tag: 'connector',
        message: `Claimed by site connector: ${site.id}`,
        details: { connectorId: site.id },
        url: href,
      });
      return site;
    }
  }
  for (const template of THEME_TEMPLATES) {
    if (template.detects(globals, doc)) {
      void logDecision({
        level: 'debug',
        tag: 'connector',
        message: `Claimed by theme template: ${template.connector.id}`,
        details: { connectorId: template.connector.id },
        url: href,
      });
      return template.connector;
    }
  }
  for (const template of DOCUMENT_TEMPLATES) {
    if (template.detects(doc)) {
      void logDecision({
        level: 'debug',
        tag: 'connector',
        message: `Claimed by document template: ${template.connector.id}`,
        details: { connectorId: template.connector.id },
        url: href,
      });
      return template.connector;
    }
  }
  if (hasLongVideo(doc)) {
    void logDecision({
      level: 'debug',
      tag: 'connector',
      message: 'Claimed by generic video connector',
      details: { connectorId: genericVideo.id },
      url: href,
    });
    return genericVideo;
  }
  if (looksReadable(doc)) {
    void logDecision({
      level: 'debug',
      tag: 'connector',
      message: 'Claimed by generic reading connector',
      details: { connectorId: genericReading.id },
      url: href,
    });
    return genericReading;
  }

  void logDecision({
    level: 'debug',
    tag: 'connector',
    message: 'No connector claimed page (returned null)',
    url: href,
  });
  return null;
}
