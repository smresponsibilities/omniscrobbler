import { isManualHistoryRecord } from './manual-history-record';
import type { MediaState, ScrobbleEvent, TrackerSession } from '../types';

type SourceMedia = Pick<MediaState | TrackerSession, 'connectorId' | 'url' | 'kind'>;

function positiveDecimalId(params: URLSearchParams, name: string): string | undefined {
  const values = params.getAll(name);
  if (values.length !== 1 || !/^\d{1,20}$/.test(values[0]!)) return undefined;
  const normalized = values[0]!.replace(/^0+/, '');
  return normalized || undefined;
}

/** Known source IDs are stronger than mutable display titles or reader page counters. */
export function sourceMediaKey(state: SourceMedia): string | undefined {
  let url: URL;
  try {
    url = new URL(state.url);
  } catch {
    return undefined;
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return undefined;
  const host = url.hostname.toLowerCase();
  const on = (domain: string) => host === domain || host.endsWith('.' + domain);
  let id: string | null | undefined;
  switch (state.connectorId) {
    case 'youtube-music':
      if (host === 'music.youtube.com' && url.pathname === '/watch') id = url.searchParams.get('v');
      break;
    case 'youtube':
      if (on('youtube.com')) {
        id =
          url.pathname === '/watch'
            ? url.searchParams.get('v')
            : /^\/(?:shorts|live)\/([A-Za-z0-9_-]+)(?:\/|$)/.exec(url.pathname)?.[1];
      }
      break;
    case 'mangadex':
      if (host === 'mangadex.org') {
        id = /^\/chapter\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\/|$)/i
          .exec(url.pathname)?.[1]
          ?.toLowerCase();
      }
      break;
    case 'webtoons':
      if (
        ['webtoons.com', 'www.webtoons.com', 'm.webtoons.com'].includes(host) &&
        /\/viewer\/?$/.test(url.pathname)
      ) {
        const series = positiveDecimalId(url.searchParams, 'title_no');
        const episode = positiveDecimalId(url.searchParams, 'episode_no');
        if (series && episode) id = series + ':' + episode;
      }
      break;
    case 'netflix':
      if (on('netflix.com')) id = /^\/watch\/(\d+)(?:\/|$)/.exec(url.pathname)?.[1];
      break;
    case 'crunchyroll':
      if (on('crunchyroll.com')) id = /^\/watch\/([A-Za-z0-9_-]+)(?:\/|$)/.exec(url.pathname)?.[1];
      break;
    case 'royal-road':
      if (on('royalroad.com') || on('royalroadl.com')) {
        id = /^\/fiction\/\d+\/[^/]+\/chapter\/(\d+)(?:\/|$)/.exec(url.pathname)?.[1];
      }
      break;
    case 'ao3':
      if (on('archiveofourown.org')) {
        const match = /^\/works\/(\d+)(?:\/chapters\/(\d+))?\/?$/.exec(url.pathname);
        if (match) id = match[1] + ':' + (match[2] ?? 'work');
      }
      break;
  }
  if (!id || !/^[A-Za-z0-9_:-]{1,160}$/.test(id)) return undefined;
  return 'source:' + state.connectorId + ':' + state.kind + ':' + id;
}

const MANGA_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function mangaDexSeriesId(href: string, base: string): string | undefined {
  try {
    const url = new URL(href, base);
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      url.hostname !== 'mangadex.org' ||
      url.username ||
      url.password
    )
      return undefined;
    const id = /^\/title\/([^/]+)(?:\/|$)/.exec(url.pathname)?.[1];
    return id && MANGA_UUID.test(id) ? id.toLowerCase() : undefined;
  } catch {
    return undefined;
  }
}

/** Broad comparison key only; it is never sufficient for automatic deduplication. */
export function mangaChapterNumberKey(state: MediaState): string | undefined {
  if (
    state.kind !== 'manga' ||
    state.connectorId !== 'mangadex' ||
    !sourceMediaKey(state) ||
    typeof state.mangaSeriesId !== 'string' ||
    !MANGA_UUID.test(state.mangaSeriesId) ||
    typeof state.chapter !== 'number' ||
    !Number.isFinite(state.chapter) ||
    state.chapter < 0 ||
    state.chapter > 100000
  )
    return undefined;
  return 'mangadex:' + state.mangaSeriesId.toLowerCase() + ':' + state.chapter;
}

/** Missing volume evidence is deliberately not sufficient for automatic deduplication. */
export function canonicalMangaChapterKey(state: MediaState): string | undefined {
  const broad = mangaChapterNumberKey(state);
  if (
    !broad ||
    typeof state.volume !== 'number' ||
    !Number.isSafeInteger(state.volume) ||
    state.volume < 0
  )
    return undefined;
  return broad + ':volume:' + state.volume;
}

/** A reader-only record, or one still waiting for a release decision, must never reach delivery. */
export function isLocalMangaOccurrence(event: ScrobbleEvent): boolean {
  return (
    event.localReread === true ||
    event.alternateRelease === true ||
    event.releaseReview === 'unreviewed' ||
    event.releaseReview === 'kept-local'
  );
}

/** A manually entered or restricted reader occurrence has no provider delivery intent. */
export function isLocalOnlyOccurrence(event: ScrobbleEvent): boolean {
  return isManualHistoryRecord(event) || isLocalMangaOccurrence(event);
}
