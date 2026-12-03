import type { Connector, MediaState } from '../types';
import { readStreamingVideoState, type DocumentLike } from './generic-video';

/**
 * The Disney+ connector handles Disney+'s streaming platform.
 */
export const disneyPlus: Connector = {
  id: 'disney-plus',
  kind: 'movie',
  matches: ['*://*.disneyplus.com/*'],

  read(): MediaState | null {
    return readStreamingVideoState(
      'disney-plus',
      'movie',
      document as unknown as DocumentLike,
      window.location.href,
      Date.now(),
    );
  },
};
