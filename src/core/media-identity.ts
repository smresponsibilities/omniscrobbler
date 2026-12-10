import type { MediaState, TrackerSession } from '../types';

type SourceMedia = Pick<MediaState | TrackerSession, 'connectorId' | 'url' | 'kind'>;

/** Known source IDs are stronger than mutable display titles or reader page counters. */
export function sourceMediaKey(state: SourceMedia): string | undefined {
  let url: URL;
  try {
    url = new URL(state.url);
  } catch {
    return undefined;
  }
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
      if (on('mangadex.org')) {
        id = /^\/chapter\/([0-9a-f-]{36})(?:\/|$)/i.exec(url.pathname)?.[1]?.toLowerCase();
      }
      break;
    case 'webtoons':
      if (on('webtoons.com') && /\/viewer\/?$/.test(url.pathname)) {
        const series = url.searchParams.get('title_no');
        const episode = url.searchParams.get('episode_no');
        if (series && episode && /^\d+$/.test(series) && /^\d+$/.test(episode)) {
          id = series + ':' + episode;
        }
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
