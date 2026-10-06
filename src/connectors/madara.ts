import type { Connector, MediaState } from '../types';
import {
  parseChapterFromText,
  extractChapterFromUrl,
  type CmsTemplateConfig,
} from '../core/cms-templates';
import { readReadingState, type DocumentLike } from './generic-reading';
import { cmsGlobal, pageGlobals, type MadaraGlobal } from './cms-globals';

/**
 * The Madara theme is a popular manga theme used by many sites
 * (e.g., MangaBooth, Madara, etc.). It exposes metadata via:
 * - Global JS object: `wp_manga` containing series/chapter info
 * - Meta tags in the page head
 * - DOM structure with .entry-title, .chapter-heading, etc.
 *
 * This connector does NOT hardcode any domains — it targets the CMS template pattern.
 */
/**
 * The marker only a Madara page carries: the theme's own global object. Detection is by global
 * and not by markup because these are the exact values `read()` parses, and because the hosts
 * running the theme change domains faster than any pattern list can follow. A selector guessed
 * from a theme's conventions would be worse than no detection at all.
 */
export function isMadaraTheme(globals: Record<string, unknown>): boolean {
  return globals.wp_manga !== undefined;
}

export const madara: Connector = {
  id: 'madara',
  kind: 'manga',
  matches: [],

  read(): MediaState | null {
    // Without the theme's global this connector has nothing the generic reading connector does
    // not already do, and claiming the page would take it away from that connector (CS-061).
    if (!isMadaraTheme(pageGlobals())) return null;

    // Try to extract from global JS object first (wp_manga)
    const wpManga = cmsGlobal<MadaraGlobal>('wp_manga');
    if (wpManga) {
      // wp_manga may contain the current story/chapter info
      const story = wpManga?.hooks?.hooks?.['wp_manga_curent_story'];
      const chapter = wpManga?.hooks?.hooks?.['wp_manga_curent_chapter'];

      if (story) {
        const title =
          typeof story === 'string' ? story : story.name || story.title || 'Unknown Title';
        let chapterNumber: number | undefined;

        if (chapter !== undefined) {
          chapterNumber = parseChapterFromText(String(chapter)) ?? undefined;
        }

        if (chapterNumber === undefined) {
          // Fallback: try to extract from URL
          chapterNumber = extractChapterFromUrl(window.location.href) ?? undefined;
        }

        return {
          connectorId: 'madara',
          kind: 'manga',
          url: window.location.href,
          rawTitle: title,
          ...(chapterNumber !== undefined ? { chapter: chapterNumber } : {}),
          progress: 0,
          paused: false,
          capturedAt: Date.now(),
        };
      }
    }

    // Fallback: use DOM parsing with the generic reading state
    const doc = document as unknown as DocumentLike;
    const state = readReadingState(doc, window.location.href, Date.now(), 0);

    if (!state) return null;

    // Override kind to manga and add chapter info if available
    state.kind = 'manga';

    // Try to extract chapter from the URL
    // The helper returns null when the URL says nothing, so null is the value to test.
    const chapterFromUrl = extractChapterFromUrl(window.location.href);
    if (chapterFromUrl !== null) {
      state.chapter = chapterFromUrl;
    }

    // Also try to parse from title/heading if present
    const titleMatch = state.rawTitle?.match(/ch(?:apter)?\s*(\d+(?:\.\d+)?)/i);
    const chapterFromTitle = titleMatch?.[1];
    if (chapterFromTitle !== undefined && state.chapter === undefined) {
      // ponytail: parseFloat preserves fractional chapters (e.g., 12.5); parseInt would drop .5
      state.chapter = parseFloat(chapterFromTitle);
    }

    return state;
  },
};

/**
 * Madara connector with template-based configuration.
 * This variant uses the CMS template config for more structured parsing.
 */
export function madaraWithTemplate(config: CmsTemplateConfig): Connector {
  return {
    id: config.templateId,
    kind: 'manga',
    matches: config.matches,

    read() {
      const doc = document as unknown as DocumentLike;

      // Try global wp_manga object first
      const wpManga = cmsGlobal<MadaraGlobal>('wp_manga');
      if (wpManga && wpManga.hooks) {
        const story = wpManga.hooks?.hooks?.['wp_manga_curent_story'] || wpManga?.curent_story;
        const chapter =
          wpManga.hooks?.hooks?.['wp_manga_curent_chapter'] || wpManga?.curent_chapter;

        if (story) {
          const title = typeof story === 'string' ? story : story.name || story.title || 'Unknown';

          let chapterNumber: number | undefined;

          if (chapter !== undefined) {
            chapterNumber = parseChapterFromText(String(chapter)) ?? undefined;
          }

          if (chapterNumber === undefined) {
            chapterNumber = extractChapterFromUrl(window.location.href) ?? undefined;
          }

          return {
            connectorId: config.templateId,
            kind: 'manga',
            url: window.location.href,
            rawTitle: title,
            ...(chapterNumber !== undefined ? { chapter: chapterNumber } : {}),
            progress: 0,
            paused: false,
            capturedAt: Date.now(),
          };
        }
      }

      // Fallback: use readReadingState for generic parsing
      const state = readReadingState(doc, window.location.href, Date.now(), 0);

      if (!state) return null;

      state.kind = 'manga';

      // Try to extract chapter from title
      const titleMatch = state.rawTitle?.match(/ch(?:apter)?\s*(\d+(?:\.\d+)?)/i);
      const chapterFromTitle = titleMatch?.[1];
      if (chapterFromTitle !== undefined && state.chapter === undefined) {
        // ponytail: parseFloat for fractional chapters (e.g., 12.5); parseInt would drop .5
        state.chapter = parseFloat(chapterFromTitle);
      }

      return state;
    },
  };
}
