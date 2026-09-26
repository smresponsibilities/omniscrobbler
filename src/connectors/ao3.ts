import type { Connector, MediaState } from '../types';
import { readReadingState, type DocumentLike } from './generic-reading';

/**
 * Fanfiction/book connector for Archive of Our Own (AO3) style pages.
 * Extracts work title, author, and chapter from page title and meta tags.
 * // ponytail: simple regex extraction; full parser upgrade path in book-template.ts
 */
export const ao3: Connector = {
  id: 'ao3',
  kind: 'novel',
  matches: ['*://*.archiveofourown.org/*', '*://*.archiveofourown.org/*'],

  async read(): Promise<MediaState | null> {
    const doc = document as unknown as DocumentLike;
    const state = readReadingState(doc, window.location.href, Date.now(), 0);

    if (!state) return null;

    state.kind = 'novel';
    state.connectorId = 'ao3';

    // ponytail: basic title parsing from document.title / meta tags
    const title = doc.title ?? '';
    state.rawTitle = title.trim();
    return state;
  },
};
