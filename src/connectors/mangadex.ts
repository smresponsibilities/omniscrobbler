import type { Connector, MediaState } from '../types';
import { mangaDexSeriesId, sourceMediaKey } from '../core/media-identity';
import { hasVisibleLoadedPanel, type DocumentLike } from './generic-reading';

export const mangadex: Connector = {
  id: 'mangadex',
  kind: 'manga',
  matches: ['*://mangadex.org/*'],
  read() {
    const doc = document as unknown as DocumentLike;
    // Without a verified page counter, the visible document can be only one of many pages.
    // Do not use document scroll depth as chapter completion evidence.
    const state = readMangaDexState(doc, location.href, Date.now());
    const visible = hasVisibleLoadedPanel('.md--reader-pages .md--page img[src]');
    return state ? { ...state, paused: !visible } : null;
  },
};

export function readMangaDexState(
  doc: DocumentLike,
  url: string,
  now: number,
  scroll = 0,
): MediaState | null {
  let page: URL;
  try {
    page = new URL(url);
  } catch {
    return null;
  }
  // Own the whole origin so a series page cannot fall back to generic reading.
  if (
    page.hostname !== 'mangadex.org' ||
    !sourceMediaKey({ connectorId: 'mangadex', kind: 'manga', url })
  )
    return null;

  // Both captured reader DOMs contain a real series link, chapter metadata and page images.
  // A title or a chapter-shaped URL alone is not evidence of readable content.
  const seriesLink = doc.querySelector('.md--reader-header .reader--header-manga');
  const series = seriesLink?.textContent?.trim();
  const href = seriesLink?.getAttribute('href');
  const mangaSeriesId = href ? mangaDexSeriesId(href, url) : undefined;
  const position = doc
    .querySelector('.md--reader-header .reader--meta.chapter')
    ?.textContent?.trim();
  const image = doc.querySelector('.md--reader-pages .md--page img[src]');
  if (!series || !position || !image?.getAttribute('src')?.trim()) return null;
  const chapter = /\bch(?:apter)?\.?\s*(\d+(?:\.\d+)?)(?![\w.]|\s*[-–—/]\s*\d)/i.exec(position);
  const number = chapter ? Number(chapter[1]) : undefined;
  const volumeMatch = /^vol(?:ume)?\.?\s*(\d+)\s*[,·-]?\s*ch(?:apter)?\b/i.exec(position);
  const volume = volumeMatch ? Number(volumeMatch[1]) : undefined;
  if (number !== undefined && (!Number.isFinite(number) || number > Number.MAX_SAFE_INTEGER))
    return null;
  const title = chapter ? `${series} - Chapter ${number}` : `${series} - ${position}`;
  // Paged mode may fit entirely in the viewport even on the first page.
  const pageText = doc.querySelector('.md--reader-header .reader--meta.page')?.textContent ?? '';
  const pages = /^\s*(?:Pg\.?|Page)\s*(\d+)\s*\/\s*(\d+)\s*$/i.exec(pageText);
  if (pageText.trim() && !pages) return null;
  let pageIndex: number | undefined;
  let pageCount: number | undefined;
  if (pages) {
    const current = Number(pages[1]);
    const total = Number(pages[2]);
    if (
      !Number.isSafeInteger(current) ||
      !Number.isSafeInteger(total) ||
      current < 1 ||
      total < current
    )
      return null;
    scroll = current / total;
    pageIndex = current;
    pageCount = total;
  }

  // The verified reader header is the title authority, even while the SPA has
  // no document title, h1 or Open Graph metadata. Do not depend on generic extraction.
  if (
    !Number.isSafeInteger(now) ||
    now < 0 ||
    !Number.isFinite(scroll) ||
    scroll < 0 ||
    scroll > 1 ||
    title.length > 4096
  )
    return null;
  return {
    connectorId: 'mangadex',
    kind: 'manga',
    url,
    rawTitle: title,
    ...(number !== undefined ? { chapter: number } : {}),
    ...(mangaSeriesId ? { mangaSeriesId } : {}),
    ...(volume !== undefined && Number.isSafeInteger(volume) ? { volume } : {}),
    ...(pageIndex !== undefined && pageCount !== undefined
      ? { page: pageIndex, pages: pageCount }
      : {}),
    progress: scroll,
    paused: false,
    capturedAt: now,
  };
}
