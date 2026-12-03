import type { Connector, MediaState } from '../types';
import { readStreamingVideoState, type DocumentLike } from './generic-video';

/**
 * The Max (HBO Max) connector handles Max's streaming platform.
 */
export const max: Connector = {
  id: 'max',
  kind: 'movie',
  matches: ['*://*.max.com/*', '*://*.hbomax.com/*'],

  read(): MediaState | null {
    return readStreamingVideoState(
      'max',
      'movie',
      document as unknown as DocumentLike,
      window.location.href,
      Date.now(),
    );
  },
};
