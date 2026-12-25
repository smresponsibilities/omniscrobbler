import { matchConnectorPattern } from '../core/site-pattern';
import { renderedPlayerArea } from '../core/player-visual-evidence';
import { SITE_CATALOG } from '../core/site-catalog';
import type { Connector, MediaKind } from '../types';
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
export { matchConnectorPattern as matchPattern } from '../core/site-pattern';

/** A video long enough to ignore tiny UI loops (< 5 s); tracker applies minDurationSeconds. */
export function hasLongVideo(doc: DocumentLike): boolean {
  return Array.from(doc.querySelectorAll('video')).some(
    (v) =>
      typeof v.duration === 'number' &&
      Number.isFinite(v.duration) &&
      v.duration >= 5 &&
      renderedPlayerArea(v) > 0,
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

/** Only shipped connectors are eligible; remote community feeds are disabled. */
export function getAllConnectors(): Connector[] {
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

// The category is useful for routing generic adapters, but is never evidence of consumption.
function withKind(connector: Connector, kind: MediaKind): Connector {
  return {
    ...connector,
    kind,
    read() {
      const state = connector.read.call(this);
      if (state) state.kind = kind;
      return state;
    },
  };
}

const genericManga = withKind(genericReading, 'manga');
const genericAnime = withKind(genericVideo, 'anime');
const dynamicAnime = withKind(dynamic, 'anime');

/**
 * Ordered page claim, per ARCHITECTURE.md section 4: first matching site connector wins, then a
 * CMS theme announces itself, then page shape picks between the two generics, then nothing runs at
 * all. `globals` is the page's `window`; it exists as a parameter so the probe is testable.
 * Remote community connectors are disabled (DEF-008).
 */
export function pickConnector(
  href: string,
  doc: DocumentLike,
  sites: readonly Connector[] = getAllConnectors(),
  globals: Record<string, unknown> = {},
): Connector | null {
  try {
    const url = new URL(href);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
  } catch {
    return null;
  }
  const catalog = SITE_CATALOG.find((entry) =>
    entry.patterns.some((pattern) => matchConnectorPattern(pattern, href)),
  );
  const manga = catalog?.category === 'manga' || catalog?.category === 'webtoons';
  const reading = manga || catalog?.category === 'books-novels';
  const counts = new Map<string, number>();
  for (const site of sites) {
    if (typeof site?.id === 'string') counts.set(site.id, (counts.get(site.id) ?? 0) + 1);
  }
  for (const site of sites) {
    if (
      !site ||
      typeof site.id !== 'string' ||
      !site.id.trim() ||
      counts.get(site.id) !== 1 ||
      !Array.isArray(site.matches) ||
      typeof site.read !== 'function'
    )
      continue;
    if (site.matches.some((pattern) => matchConnectorPattern(pattern, href))) {
      if (site.id === 'dynamic') {
        if (reading && !hasLongVideo(doc) && looksReadable(doc)) {
          if (catalog?.connectorType === 'book') return isBookPage(doc) ? bookTemplate : null;
          return manga ? genericManga : genericReading;
        }
        if (catalog?.category === 'anime' && hasLongVideo(doc)) return dynamicAnime;
      }
      return site;
    }
  }
  for (const template of THEME_TEMPLATES) {
    if (template.detects(globals, doc)) {
      return template.connector;
    }
  }
  for (const template of DOCUMENT_TEMPLATES) {
    if (template.detects(doc)) {
      return template.connector;
    }
  }
  if (hasLongVideo(doc)) {
    return catalog?.category === 'anime' ? genericAnime : genericVideo;
  }
  // A known video site without playback cannot fall through to a novel scrobble.
  // A book catalog without a book signal cannot fall through to its reviews either.
  if (catalog && (!reading || catalog.connectorType === 'book')) return null;
  if (looksReadable(doc)) {
    return manga ? genericManga : genericReading;
  }

  return null;
}
