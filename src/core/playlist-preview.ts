import { browser } from 'wxt/browser';
import { consentFetch } from './data-consent';
import { youtubeId } from './learning-selection';
export const PLAYLIST_API = 'https://youtube.googleapis.com/*';
export interface PlaylistVideo {
  id: string;
  title: string;
}
export function playlistPage(
  body: unknown,
  playlist: string,
): { videos: PlaylistVideo[]; next?: string } {
  const value = body as { items?: unknown[]; nextPageToken?: unknown } | null;
  if (!Array.isArray(value?.items) || value.items.length > 50)
    throw new Error('Invalid playlist response.');
  const videos: PlaylistVideo[] = [];
  for (const item of value.items) {
    const row = item as {
      snippet?: { playlistId?: string; title?: string };
      contentDetails?: { videoId?: string };
    } | null;
    const id = row?.contentDetails?.videoId;
    const title = row?.snippet?.title;
    if (
      row?.snippet?.playlistId !== playlist ||
      typeof id !== 'string' ||
      !/^[A-Za-z0-9_-]{11}$/.test(id) ||
      typeof title !== 'string' ||
      !title.trim() ||
      title.length > 500
    )
      continue;
    videos.push({ id, title });
  }
  const next = value.nextPageToken;
  if (next !== undefined && (typeof next !== 'string' || !next || next.length > 1024))
    throw new Error('Invalid page token.');
  return { videos, ...(typeof next === 'string' ? { next } : {}) };
}
/** On-demand, view-only API Data. No API-derived record or key is ever written to storage. */
export async function discoverPlaylist(
  raw: string,
  key: string,
): Promise<{ videos: PlaylistVideo[]; truncated: boolean }> {
  const id = youtubeId(raw, 'playlist');
  if (!id || !/^[A-Za-z0-9_-]{20,100}$/.test(key))
    throw new Error('Enter a valid public playlist and API key.');
  const videos = new Map<string, PlaylistVideo>();
  const tokens = new Set<string>();
  let next: string | undefined;
  for (let page = 0; page < 5; page++) {
    if (!(await browser.permissions.contains({ origins: [PLAYLIST_API] })))
      throw new Error('YouTube API permission required.');
    const url = new URL('https://youtube.googleapis.com/youtube/v3/playlistItems');
    url.searchParams.set('part', 'snippet,contentDetails');
    url.searchParams.set('playlistId', id);
    url.searchParams.set('maxResults', '50');
    url.searchParams.set(
      'fields',
      'nextPageToken,items(snippet(playlistId,title),contentDetails(videoId))',
    );
    if (next) url.searchParams.set('pageToken', next);
    const { response, body } = await consentFetch('tracker').json(
      url,
      { headers: { 'X-Goog-Api-Key': key }, credentials: 'omit', redirect: 'error' },
      true,
    );
    if (!response.ok)
      throw new Error('Playlist API request failed. Check key, quota and playlist visibility.');
    const result = playlistPage(body, id);
    for (const video of result.videos) if (!videos.has(video.id)) videos.set(video.id, video);
    next = result.next;
    if (!next) return { videos: [...videos.values()], truncated: false };
    if (tokens.has(next)) throw new Error('Repeated playlist pagination token.');
    tokens.add(next);
  }
  return { videos: [...videos.values()], truncated: !!next };
}
