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
 * This connector does NOT hardcode any domains — it targets the CMS template pattern.
 */
/**
 * The marker only a PsyPlay page carries: one of the theme's own globals, which are also the
 * values `read()` parses. See `isMadaraTheme` for why detection is by global rather than markup.
 */
export function isPsyPlayTheme(globals: Record<string, unknown>): boolean {
  return (
    globals.psy_media !== undefined ||
    globals.psy_player !== undefined ||
    globals.psy_data !== undefined
  );
}

export const psyplay: Connector = {
  id: 'psyplay',
  kind: 'movie',
  matches: [],

  read(): MediaState | null {
    // Without the theme's globals this connector is a generic video read with a different id,
    // so it must decline the page and leave it to the generic fallbacks (CS-061).
    if (!isPsyPlayTheme(pageGlobals())) return null;

    // Try global JS objects first
    const psyMedia = cmsGlobal<CmsMedia>('psy_media');
    const psyPlayer = cmsGlobal<CmsMedia>('psy_player');
    const psyData = cmsGlobal<CmsMedia>('psy_data');

    // Check for movie/series data in psy_media
    if (psyMedia) {
      const title = psyMedia.title || psyMedia.name || psyMedia.movie_title;
      const type = psyMedia.type || psyMedia.post_type || 'movie';

      if (title) {
        // Extract season/episode if present
        let season: number | undefined;
        let episode: number | undefined;

        if (psyMedia.season_number) {
          season = Number(psyMedia.season_number);
        }
        if (psyMedia.episode_number) {
          episode = Number(psyMedia.episode_number);
        }

        // If no explicit season/episode, try to parse from title
        if (season === undefined && episode === undefined) {
          const seMatch = String(title).match(/[sS](\d+)\s*[eE](\d+)/);
          if (seMatch) {
            season = Number(seMatch[1]);
            episode = Number(seMatch[2]);
          }
        }

        return {
          connectorId: 'psyplay',
          kind: type === 'series' || type === 'tv' || type === 'show' ? 'show' : 'movie',
          url: window.location.href,
          rawTitle: String(title),
          ...(season !== undefined ? { season } : {}),
          ...(episode !== undefined ? { episode } : {}),
          progress: 0,
          paused: false,
          capturedAt: Date.now(),
        };
      }
    }

    // Check for player info in psy_player
    if (psyPlayer) {
      const title = psyPlayer.title || psyPlayer.movie_title;
      if (title) {
        return {
          connectorId: 'psyplay',
          kind: 'movie',
          url: window.location.href,
          rawTitle: String(title),
          progress: 0,
          paused: false,
          capturedAt: Date.now(),
        };
      }
    }

    // Check psy_data
    if (psyData) {
      const title = psyData.title || psyData.name;
      if (title) {
        return {
          connectorId: 'psyplay',
          kind: 'movie',
          url: window.location.href,
          rawTitle: String(title),
          progress: 0,
          paused: false,
          capturedAt: Date.now(),
        };
      }
    }

    // Fallback: use DOM parsing with generic video state
    const doc = document as unknown as DocumentLike;
    const state = readVideoState(doc, window.location.href, Date.now());

    if (!state) return null;

    // Override connectorId
    state.connectorId = 'psyplay';

    // Try to extract from JSON-LD if present
    const jsonLdScript = doc.querySelector('script[type="application/ld+json"]');
    if (jsonLdScript) {
      try {
        const json = JSON.parse(jsonLdScript.textContent ?? '');
        const entity = Array.isArray(json) ? json[0] : json;
        if (entity && entity['@type']) {
          const type = Array.isArray(entity['@type']) ? entity['@type'].join(',') : entity['@type'];

          if (type.includes('Movie')) {
            state.kind = 'movie';
          } else if (type.includes('TVSeries') || type.includes('TVEpisode')) {
            state.kind = 'show';
            if (entity.seasonNumber) {
              state.season = Number(entity.seasonNumber);
            }
            if (entity.episodeNumber) {
              state.episode = Number(entity.episodeNumber);
            }
          }
        }
      } catch {
        // Ignore JSON parsing errors
      }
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
