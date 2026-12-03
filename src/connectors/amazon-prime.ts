import type { Connector, MediaState } from '../types';
import { readStreamingVideoState, type DocumentLike } from './generic-video';

/**
 * The Amazon Prime Video connector handles Prime Video's streaming platform.
 */
export const amazonPrime: Connector = {
  id: 'amazon-prime',
  kind: 'movie',
  matches: ['*://*.amazon.com/*', '*://*.primevideo.com/*'],

  read(): MediaState | null {
    return readStreamingVideoState(
      'amazon-prime',
      'movie',
      document as unknown as DocumentLike,
      window.location.href,
      Date.now(),
    );
  },
};
