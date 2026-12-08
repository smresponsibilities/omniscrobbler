import type { Connector, MediaState } from '../types';
import {
  hasReaderContent,
  readReadingState,
  scrollDepth,
  type DocumentLike,
  type ScrollingDocumentLike,
} from './generic-reading';

export const batoto: Connector = {
  id: 'batoto',
  kind: 'manga',
  matches: ['*://*.bato.to/*'],
  read() {
    const doc = document as unknown as DocumentLike;
    return readBatotoState(
      doc,
      location.href,
      Date.now(),
      scrollDepth(document as unknown as ScrollingDocumentLike),
    );
  },
};

export function readBatotoState(
  doc: DocumentLike,
  url: string,
  now: number,
  scroll = 0,
): MediaState | null {
  if (!hasReaderContent(doc, url, true)) return null;
  const state = readReadingState(doc, url, now, scroll);
  if (!state) return null;
  state.connectorId = 'batoto';
  state.kind = 'manga';
  return state;
}
