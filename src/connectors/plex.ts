import type { Connector, MediaState } from '../types';
import { readStreamingVideoState, type DocumentLike } from './generic-video';

/**
 * The Plex connector handles Plex's streaming platform.
 */
export const plex: Connector = {
  id: 'plex',
  kind: 'movie',
  matches: ['*://*.plex.tv/*', '*://localhost:32400/*'],

  read(): MediaState | null {
    return readStreamingVideoState(
      'plex',
      'movie',
      document as unknown as DocumentLike,
      window.location.href,
      Date.now(),
    );
  },
};
