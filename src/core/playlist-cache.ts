import { browser } from 'wxt/browser';
import { get, update } from './storage';
import { hasDataConsent } from './data-consent';
import { PLAYLIST_API, type PlaylistVideo } from './playlist-preview';
import { youtubeId } from './learning-selection';
export const PLAYLIST_CACHE_KEY = 'playlist-discovery-cache:v1';
const TTL = 24 * 3600000;
interface Preview {
  id: string;
  fetchedAt: number;
  videos: PlaylistVideo[];
  truncated: boolean;
}
export function validPlaylistCache(raw: unknown, now = Date.now()): Preview | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const value = raw as Preview;
  if (
    typeof value.id !== 'string' ||
    !/^[A-Za-z0-9_-]{10,150}$/.test(value.id) ||
    !Number.isSafeInteger(value.fetchedAt) ||
    value.fetchedAt > now ||
    now - value.fetchedAt >= TTL ||
    typeof value.truncated !== 'boolean' ||
    !Array.isArray(value.videos) ||
    value.videos.length > 250 ||
    value.videos.some(
      (row) =>
        !row ||
        typeof row.id !== 'string' ||
        !/^[A-Za-z0-9_-]{11}$/.test(row.id) ||
        typeof row.title !== 'string' ||
        !row.title.trim() ||
        row.title.length > 500,
    ) ||
    new Set(value.videos.map((row) => row.id)).size !== value.videos.length
  )
    return undefined;
  return {
    id: value.id,
    fetchedAt: value.fetchedAt,
    truncated: value.truncated,
    videos: value.videos.map((row) => ({ id: row.id, title: row.title })),
  };
}
async function allowed() {
  return (
    (await browser.permissions.contains({ origins: [PLAYLIST_API] })) &&
    (await hasDataConsent('tracker'))
  );
}
export async function clearPlaylistCache() {
  await update(PLAYLIST_CACHE_KEY, () => null);
}
export async function loadPlaylistCache(): Promise<Preview | undefined> {
  const value = validPlaylistCache(await get(PLAYLIST_CACHE_KEY));
  if (!value || !(await allowed())) {
    await clearPlaylistCache();
    return undefined;
  }
  return value;
}
export async function savePlaylistCache(
  url: string,
  result: { videos: PlaylistVideo[]; truncated: boolean },
) {
  if (!(await allowed())) throw new Error('Playlist data permission revoked.');
  const value = validPlaylistCache({
    id: youtubeId(url, 'playlist'),
    fetchedAt: Date.now(),
    ...result,
  });
  if (!value) throw new Error('Invalid discovery result.');
  await update(PLAYLIST_CACHE_KEY, () => value);
}
export async function expirePlaylistCache() {
  const raw = await get(PLAYLIST_CACHE_KEY);
  if (raw == null) return;
  if (!validPlaylistCache(raw) || !(await allowed())) await clearPlaylistCache();
}
