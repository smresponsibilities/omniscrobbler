import type { Connector, MediaState } from '../types';
import { readReadingState, type DocumentLike } from './generic-reading';

export const mangadex: Connector = {
  id: 'mangadex',
  kind: 'manga',
  matches: ['*://mangadex.org/chapter/*'],
  read() {
    const doc = document as unknown as DocumentLike;
    const state = readReadingState(doc, location.href, Date.now(), 0);
    if (!state) return null;
    state.kind = 'manga';
    return state;
  },
};

export function readMangaDexState(doc: DocumentLike, url: string, now: number): MediaState | null {
  const state = readReadingState(doc, url, now, 0);
  if (!state) return null;
  state.connectorId = 'mangadex';
  state.kind = 'manga';
  return state;
}
