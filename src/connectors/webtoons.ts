import type { Connector, MediaState } from '../types';
import {
  currentReaderProgress,
  hasVisibleLoadedPanel,
  readReadingState,
  type DocumentLike,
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
    const { progress, visible } = currentReaderProgress('#_imageList');
    const state = readWebtoonsState(doc, location.href, Date.now(), progress);
    return state
      ? { ...state, paused: !visible || !hasVisibleLoadedPanel('#_imageList img[src]') }
      : null;
  },
};

/** Pure twin for fixture tests. `scroll` is the caller-measured scroll depth, like `read()`'s. */
export function readWebtoonsState(
  doc: DocumentLike,
  url: string,
  now: number,
  scroll = 0,
): MediaState | null {
  // Retain the broad origin claim so generic reading cannot capture listings or error pages.
  let page: URL;
  try {
    page = new URL(url);
  } catch {
    return null;
  }
  if (
    !['http:', 'https:'].includes(page.protocol) ||
    page.username ||
    page.password ||
    !['webtoons.com', 'www.webtoons.com', 'm.webtoons.com'].includes(page.hostname) ||
    !/\/viewer\/?$/.test(page.pathname)
  )
    return null;
  const panel = doc.querySelector(
    '#_imageList img[data-url]:not([data-url=""]), #_imageList img[src]:not([src=""])',
  );
  if (!panel || !(panel.getAttribute('data-url')?.trim() || panel.getAttribute('src')?.trim()))
    return null;

  const state = readReadingState(doc, url, now, scroll);
  if (!state) return null;
  // Ambiguous or invalid explicit IDs must not degrade to title-based capture.
  for (const key of ['title_no', 'episode_no']) {
    const values = page.searchParams.getAll(key);
    if (
      values.length > 1 ||
      (values.length === 1 && (!/^\d{1,20}$/.test(values[0]!) || /^0+$/.test(values[0]!)))
    )
      return null;
  }
  const episode = page.searchParams.get('episode_no');
  const slug = page.pathname.split('/').filter(Boolean).at(-2) ?? '';
  const chapter = episode ?? /(?:^|-)ep-(\d+)$/.exec(slug)?.[1];
  // A series slug can contain numbers unrelated to the episode.
  delete state.chapter;
  if (chapter && /^\d+$/.test(chapter)) {
    const number = Number(chapter);
    if (Number.isSafeInteger(number) && number > 0) state.chapter = number;
  }
  state.connectorId = 'webtoons';
  state.kind = 'manga';
  return state;
}
