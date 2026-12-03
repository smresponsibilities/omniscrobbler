import type { Connector, MediaState } from '../types';
import { readVideoState, type DocumentLike } from './generic-video';
import { cmsGlobal, pageGlobals, type CmsMedia } from './cms-globals';

/**
 * The PsyPlay theme is a WordPress theme for streaming sites
 * similar to DooPlay. It exposes metadata via:
 * - Global JS objects: `psy_player`, `psy_data`, `psy_media`
 * - Meta tags (Open Graph, JSON-LD)
 * - Data attributes on player elements
 * - Standard HTML5 player elements
 *
 * This connector does NOT hardcode any domains; it targets the CMS template pattern.
 */
/**
 * The marker only a PsyPlay page carries: one of the theme's own globals, which are also the
 * values `read()` parses. See `isMadaraTheme` for why detection is by global rather than markup.
 */
export function isPsyPlayTheme(globals: Record<string, unknown>, doc?: DocumentLike): boolean {
  if (
    globals.psy_media !== undefined ||
    globals.psy_player !== undefined ||
    globals.psy_data !== undefined
  ) {
    return true;
  }
  return Boolean(doc?.querySelector('.psy-player, #psy-player'));
}

export const psyplay: Connector = {
  id: 'psyplay',
  kind: 'movie',
  matches: [],

  read(): MediaState | null {
    const doc = document as unknown as DocumentLike;
    if (!isPsyPlayTheme(pageGlobals(), doc)) return null;

    const state = readVideoState(doc, window.location.href, Date.now());
    if (!state) return null;

    state.connectorId = 'psyplay';

    const psyMedia = cmsGlobal<CmsMedia>('psy_media');
    const psyPlayer = cmsGlobal<CmsMedia>('psy_player');
    const psyData = cmsGlobal<CmsMedia>('psy_data');
    const source = psyMedia ?? psyPlayer ?? psyData;
    if (source) {
      const title = source.title || source.name || source.movie_title;
      if (title) state.rawTitle = String(title);
      const type = source.type || source.post_type;
      if (type === 'series' || type === 'tv' || type === 'show') state.kind = 'show';
      if (source.season_number) state.season = Number(source.season_number);
      if (source.episode_number) state.episode = Number(source.episode_number);
    }

    return state;
  },
};

/**
 * Read PsyPlay state from a document-like object.
 * Used for testing and for sites where the global JS objects are available.
 */
export function readPsyPlayState(doc: DocumentLike, url: string, now: number): MediaState | null {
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
    connectorId: 'psyplay',
    kind,
    url,
    rawTitle: title,
    progress: 0,
    paused: false,
    capturedAt: now,
  };

  state.connectorId = 'psyplay';

  return state;
}
