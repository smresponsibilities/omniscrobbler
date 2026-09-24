import type { Connector } from '../types';
import { readReadingState } from './generic-reading';

export const asurascans: Connector = {
  id: 'asurascans',
  kind: 'manga',
  matches: ['https://asurascans.com/chapter/*'],
  read() {
    return readReadingState(document as unknown as DocumentLike, location.href, Date.now(), 0);
  },
};
