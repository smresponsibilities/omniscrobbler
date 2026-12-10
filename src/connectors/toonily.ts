import type { Connector, MediaState } from '../types';
import {
  hasReaderContent,
  readReadingState,
  scrollDepth,
  type DocumentLike,
  type ScrollingDocumentLike,
} from './generic-reading';

export const toonily: Connector = {
  id: 'toonily',
  kind: 'manga',
  matches: ['*://*.toonily.com/*'],
  read() {
    const doc = document as unknown as DocumentLike;
    return readToonilyState(
      doc,
      location.href,
      Date.now(),
      scrollDepth(document as unknown as ScrollingDocumentLike),
    );
  },
};

export function readToonilyState(
  doc: DocumentLike,
  url: string,
  now: number,
  scroll = 0,
): MediaState | null {
  if (!hasReaderContent(doc, url, true)) return null;
  const state = readReadingState(doc, url, now, scroll);
  if (!state) return null;
  state.connectorId = 'toonily';
  state.kind = 'manga';
  return state;
}
