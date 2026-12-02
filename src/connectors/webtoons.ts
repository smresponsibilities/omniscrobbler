import type { Connector, MediaState } from '../types';
import {
  readReadingState,
  scrollDepth,
  type DocumentLike,
  type ScrollingDocumentLike,
} from './generic-reading';

export const webtoons: Connector = {
  id: 'webtoons',
  kind: 'manga',
  // Real Webtoons URLs live on www/m subdomains and the episode viewer path is
  // /en/{genre}/{series-slug}/ep-{n}/viewer, not the /en/title/*/* shape the original
  // pattern claimed. `*.webtoons.com` keeps `webtoons.com` itself covered too, since the
  // pattern's subdomain part is optional.
  matches: ['*://*.webtoons.com/*'],
  read() {
    const doc = document as unknown as DocumentLike;
    const state = readReadingState(
      doc,
      location.href,
      Date.now(),
      scrollDepth(document as unknown as ScrollingDocumentLike),
    );
    if (!state) return null;
    state.connectorId = 'webtoons';
    state.kind = 'manga';
    return state;
  },
};

/** Pure twin for fixture tests. `scroll` is the caller-measured scroll depth, like `read()`'s. */
export function readWebtoonsState(
  doc: DocumentLike,
  url: string,
  now: number,
  scroll = 0,
): MediaState | null {
  const state = readReadingState(doc, url, now, scroll);
  if (!state) return null;
  state.connectorId = 'webtoons';
  state.kind = 'manga';
  return state;
}
