import type { Connector, MediaState } from '../types';
import { readReadingState, type DocumentLike } from './generic-reading';

export const webtoons: Connector = {
  id: 'webtoons',
  kind: 'manga',
  matches: ['*://webtoons.com/en/title/*/*'],
  read() {
    const doc = document as unknown as DocumentLike;
    const state = readReadingState(doc, location.href, Date.now(), 0);
    if (!state) return null;
    state.kind = 'manga';
    return state;
  },
};

export function readWebtoonsState(doc: DocumentLike, url: string, now: number): MediaState | null {
  const state = readReadingState(doc, url, now, 0);
  if (!state) return null;
  state.connectorId = 'webtoons';
  state.kind = 'manga';
  return state;
}
