import type { Connector } from '../types';
import { readReadingState } from './generic-reading';

export const toonily: Connector = {
  id: 'toonily',
  kind: 'manga',
  matches: ['https://toonily.com/*'],
  read() {
    return readReadingState(document as unknown as DocumentLike, location.href, Date.now(), 0);
  },
};
