import type { Connector, MediaState } from '../types';
import { readStreamingVideoState, type DocumentLike } from './generic-video';

/**
 * The Crunchyroll connector handles Crunchyroll's streaming platform.
 */
export const crunchyroll: Connector = {
  id: 'crunchyroll',
  kind: 'anime', // ponytail: fixed to anime; show/movie distinction via JSON-LD
  matches: ['*://*.crunchyroll.com/*'],

  read(): MediaState | null {
    return readStreamingVideoState(
      'crunchyroll',
      'anime',
      document as unknown as DocumentLike,
      window.location.href,
      Date.now(),
    );
  },
};
