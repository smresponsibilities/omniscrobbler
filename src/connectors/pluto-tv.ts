import type { Connector, MediaState } from '../types';
import { readStreamingVideoState, type DocumentLike } from './generic-video';

/**
 * The Pluto TV connector handles Pluto TV's streaming platform.
 */
export const plutoTV: Connector = {
  id: 'pluto-tv',
  kind: 'movie',
  matches: ['*://*.pluto.tv/*'],

  read(): MediaState | null {
    return readStreamingVideoState(
      'pluto-tv',
      'movie',
      document as unknown as DocumentLike,
      window.location.href,
      Date.now(),
    );
  },
};
