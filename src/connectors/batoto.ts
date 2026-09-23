import type { Connector, MediaState } from '../types';
import { readReadingState, type DocumentLike } from './generic-reading';

export const batoto: Connector = {
  id: 'batoto',
  kind: 'manga',
  matches: ['*://bato.to/chapter/*'],
  read() {
    const doc = document as unknown as DocumentLike;
    const state = readReadingState(doc, location.href, Date.now(), 0);
    if (!state) return null;
    state.kind = 'manga';
    return state;
  },
};

export function readBatotoState(doc: DocumentLike, url: string, now: number): MediaState | null {
  const state = readReadingState(doc, url, now, 0);
  if (!state) return null;
  state.connectorId = 'batoto';
  state.kind = 'manga';
  return state;
}
