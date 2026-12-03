import type { Connector, MediaState } from '../types';
import { readVideoState, type DocumentLike } from './generic-video';
import { cmsGlobal, pageGlobals, type CmsMedia } from './cms-globals';

/**
 * The DooPlay theme is a popular WordPress theme for streaming sites
 * (by DooPlayDev). It exposes metadata via:
 * - Global JS objects: `doo_player`, `doo_doclub`, `doo_media`
 * - Meta tags (Open Graph, JSON-LD)
 * - Data attributes on elements (e.g., `data-movie-id`, `data-episode-id`)
 * - DOM structure with specific class names (.entry-title, .data-movie, etc.)
 *
 * This connector does NOT hardcode any domains; it targets the CMS template pattern.
 * Works across any site using the DooPlay theme.
 */
/**
 * The marker only a DooPlay page carries: one of the theme's own globals, which are also the
 * values `read()` parses. See `isMadaraTheme` for why detection is by global rather than markup.
 */
export function isDooPlayTheme(globals: Record<string, unknown>, doc?: DocumentLike): boolean {
  if (
    globals.doo_media !== undefined ||
    globals.doo_player !== undefined ||
    globals.doo_doclub !== undefined
  ) {
    return true;
  }
  return Boolean(
    doc?.querySelector('.dooplay_player, #dooplay_player_response, .data-movie[data-movie-id]'),
  );
}

export const dooplay: Connector = {
  id: 'dooplay',
  kind: 'movie',
  matches: [],

  read(): MediaState | null {
    const doc = document as unknown as DocumentLike;
    if (!isDooPlayTheme(pageGlobals(), doc)) return null;

    const videoState = readVideoState(doc, window.location.href, Date.now());
    if (!videoState) return null;

    videoState.connectorId = 'dooplay';

    // Enrich title/kind/season/episode from theme globals or DooPlay attributes when present.
    const dooMedia = cmsGlobal<CmsMedia>('doo_media');
    const dooPlayer = cmsGlobal<CmsMedia>('doo_player');
    const dooDoclub = cmsGlobal<CmsMedia>('doo_doclub');
    const source = dooMedia ?? dooPlayer ?? dooDoclub;
    if (source) {
      const title = source.title || source.name || source.movie_title;
      if (title) videoState.rawTitle = String(title);
      const type = source.type || source.post_type;
      if (type === 'series' || type === 'tv' || type === 'show') videoState.kind = 'show';
      if (source.season_number) videoState.season = Number(source.season_number);
      if (source.episode_number) videoState.episode = Number(source.episode_number);
    }

    const movieEl = doc.querySelector('.data-movie, [data-movie-id]');
    if (movieEl) {
      const title = movieEl.getAttribute('data-movie-title') || movieEl.getAttribute('data-title');
      if (title) {
        videoState.rawTitle = title;
      }
    }

    return videoState;
  },
};

/**
 * Read DooPlay state from a document-like object.
 * Used for testing and for sites where the global JS objects are available.
 */
export function readDooPlayState(doc: DocumentLike, url: string, now: number): MediaState | null {
  // First try to extract metadata from JSON-LD or page title
  const jsonLdScript = doc.querySelector('script[type="application/ld+json"]');
  const ogTitle = doc.querySelector('meta[property="og:title"]')?.getAttribute?.('content') ?? null;
  const title = ogTitle ?? doc.title ?? '';

  if (!title) return null;

  // Determine kind from JSON-LD if available
  let kind: 'movie' | 'show' = 'movie';
  if (jsonLdScript) {
    try {
      const json = JSON.parse(jsonLdScript.textContent ?? '');
      const entity = Array.isArray(json) ? json[0] : json;
      if (entity && entity['@type']) {
        const type = Array.isArray(entity['@type']) ? entity['@type'].join(',') : entity['@type'];

        if (type.includes('TVSeries') || type.includes('TVEpisode')) {
          kind = 'show';
        }
      }
    } catch {
      // Ignore JSON parsing errors
    }
  }

  // Try to extract from generic video state as fallback (for sites with video players)
  const videoState = readVideoState(doc, url, now);
  const state = videoState ?? {
    connectorId: 'dooplay',
    kind,
    url,
    rawTitle: title,
    progress: 0,
    paused: false,
    capturedAt: now,
  };

  state.connectorId = 'dooplay';

  // Try to extract from data attributes
  const movieEl = doc.querySelector('.data-movie, [data-movie-id]');
  if (movieEl) {
    const dataTitle =
      movieEl.getAttribute('data-movie-title') || movieEl.getAttribute('data-title');
    if (dataTitle) {
      state.rawTitle = dataTitle;
    }
  }

  return state;
}
