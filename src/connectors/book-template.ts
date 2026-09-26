import type { Connector, MediaState } from '../types';

/**
 * Template-based connector for general book tracking sites (Goodreads, BookBub, etc.).
 * Reads book metadata from JSON-LD (`Book` schema), OpenGraph (`og:book`), and meta tags.
 * // ponytail: domain list is a static config; swap in a CDN-hosted list later
 */
export const bookTemplate: Connector = {
  id: 'book-template',
  kind: 'novel',
  matches: [],

  async read(): Promise<MediaState | null> {
    // ponytail: placeholder; full DOM parsing depends on fixtures and book-template config
    return null;
  },
};
