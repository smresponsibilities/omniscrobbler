import type { Connector, MediaState } from '../types';
import { readReadingState, type DocumentLike } from './generic-reading';

/**
 * Web novel connector for platforms like Royal Road (and similar CMS clones).
 * Extracts chapter number from URL path and uses scroll depth for reading progress.
 * // ponytail: domain list is a static config; swap in a CDN-hosted list later
 */
export const royalRoad: Connector = {
  id: 'royal-road',
  kind: 'novel',
  matches: ['*://*.royalroad.com/*', '*://*.royalroadl.com/*'],

  async read(): Promise<MediaState | null> {
    const doc = document as unknown as DocumentLike;
    const state = readReadingState(doc, window.location.href, Date.now(), 0);

    if (!state) return null;

    state.kind = 'novel';
    state.connectorId = 'royal-road';

    // ponytail: simple regex extraction; full parser upgrade path in book-template.ts
    const match = window.location.href.match(/\/chapter\/(\d+)/i);
    if (match) {
      state.chapter = parseFloat(match[1]);
    }

    return state;
  },
};
