import type { Connector, MediaState } from '../types';
import { readStreamingVideoState, type DocumentLike } from './generic-video';

/**
 * The Tubi connector handles Tubi's streaming platform.
 */
export const tubi: Connector = {
  id: 'tubi',
  kind: 'movie',
  matches: ['*://*.tubitv.com/*'],

  read(): MediaState | null {
    return readStreamingVideoState(
      'tubi',
      'movie',
      document as unknown as DocumentLike,
      window.location.href,
      Date.now(),
    );
  },
};
