import type { Connector, MediaState } from '../types';
import { readStreamingVideoState, type DocumentLike } from './generic-video';

/**
 * The Netflix connector handles Netflix's streaming platform.
 */
export const netflix: Connector = {
  id: 'netflix',
  kind: 'movie', // ponytail: fixed to movie; site connector handles shows via JSON-LD
  matches: ['*://*.netflix.com/*'],

  read(): MediaState | null {
    return readStreamingVideoState(
      'netflix',
      'movie',
      document as unknown as DocumentLike,
      window.location.href,
      Date.now(),
    );
  },
};
