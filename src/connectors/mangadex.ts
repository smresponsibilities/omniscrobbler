import type { Connector, MediaState } from '../types';
import {
  readReadingState,
  scrollDepth,
  type DocumentLike,
  type ScrollingDocumentLike,
} from './generic-reading';

export const mangadex: Connector = {
  id: 'mangadex',
  kind: 'manga',
  matches: ['*://mangadex.org/chapter/*'],
  read() {
    const doc = document as unknown as DocumentLike;
    return readMangaDexState(
      doc,
      location.href,
      Date.now(),
      scrollDepth(document as unknown as ScrollingDocumentLike),
    );
  },
};

export function readMangaDexState(
  doc: DocumentLike,
  url: string,
  now: number,
  scroll = 0,
): MediaState | null {
  const state = readReadingState(doc, url, now, scroll);
  if (!state) return null;
  state.connectorId = 'mangadex';
  state.kind = 'manga';
  return state;
}
