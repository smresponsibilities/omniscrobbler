import type { Connector, MediaState } from '../types';
import {
  parseChapterFromText,
  extractChapterFromUrl,
  type CmsTemplateConfig,
} from '../core/cms-templates';
import { readReadingState, type DocumentLike } from './generic-reading';

/**
 * The Madara theme is a popular manga theme used by many sites
 * (e.g., MangaBooth, Madara, etc.). It exposes metadata via:
 * - Global JS object: `wp_manga` containing series/chapter info
 * - Meta tags in the page head
 * - DOM structure with .entry-title, .chapter-heading, etc.
 *
 * This connector does NOT hardcode any domains — it targets the CMS template pattern.
 */
export const madara: Connector = {
  id: 'madara',
  kind: 'manga',
  matches: [],

  async read(): Promise<MediaState | null> {
    // Try to extract from global JS object first (wp_manga)
    // ponytail: `window as any` avoids full declarations for CMS globals
    const wpManga = (window as any)?.wp_manga;
    if (wpManga) {
      // wp_manga may contain the current story/chapter info
      const story = wpManga?.hooks?.hooks?.['wp_manga_curent_story'];
      const chapter = wpManga?.hooks?.hooks?.['wp_manga_curent_chapter'];

      if (story) {
        const title =
          typeof story === 'string' ? story : story.name || story.title || 'Unknown Title';
        let chapterNumber: number | undefined;

        if (chapter !== undefined) {
          chapterNumber = parseChapterFromText(String(chapter));
        }

        if (chapterNumber === undefined) {
          // Fallback: try to extract from URL
          chapterNumber = extractChapterFromUrl(window.location.href);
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
    const chapterFromUrl = extractChapterFromUrl(window.location.href);
    if (chapterFromUrl !== undefined) {
      state.chapter = chapterFromUrl;
    }

    // Also try to parse from title/heading if present
    const titleMatch = state.rawTitle?.match(/ch(?:apter)?\s*(\d+(?:\.\d+)?)/i);
    if (titleMatch) {
      if (state.chapter === undefined) {
        state.chapter = parseInt(titleMatch[1]);
      }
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
      const wpManga = (window as any)?.wp_manga;
      if (wpManga && wpManga.hooks) {
        const story = wpManga.hooks?.hooks?.['wp_manga_curent_story'] || wpManga?.curent_story;
        const chapter =
          wpManga.hooks?.hooks?.['wp_manga_curent_chapter'] || wpManga?.curent_chapter;

        if (story) {
          const title = typeof story === 'string' ? story : story.name || story.title || 'Unknown';

          let chapterNumber: number | undefined;

          if (chapter !== undefined) {
            chapterNumber = parseChapterFromText(String(chapter));
          }

          if (chapterNumber === undefined) {
            chapterNumber = extractChapterFromUrl(window.location.href);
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
      if (titleMatch) {
        if (state.chapter === undefined) {
          // ponytail: parseFloat for fractional chapters (e.g., 12.5); parseInt would drop .5
          state.chapter = parseFloat(titleMatch[1]);
        }
      }

      return state;
    },
  };
}
