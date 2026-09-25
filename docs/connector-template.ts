import type { Connector, MediaState } from '../types';
import { readReadingState, type DocumentLike } from './generic-reading';

/** Match patterns for the sites this connector claims */
const matches: string[] = [
  // Add your URL patterns here, e.g.:
  // 'https://example.com/*',
  // 'https://reader.example.com/*',
];

export const my-connector: Connector = {
  id: 'my-connector',
  kind: 'manga', // or 'movie', 'show', 'anime', 'novel'
  matches,
  read() {
    // Implementation: find the element, extract title, set kind, return MediaState
    // See src/connectors/generic-reading.ts for patterns
    return null; // placeholder – implement this
  },
};