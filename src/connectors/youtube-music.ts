import type { MediaState } from '../types';
import { musicId } from '../core/music-observation';

/** Narrow, fail-closed pilot: exact watch ID, one player, visible current track metadata and no ads. */
export function readYouTubeMusic(
  doc: Document,
  url: string,
  now: number,
  metadata?: Pick<MediaMetadata, 'title' | 'artist'> | null,
): MediaState | null {
  const id = musicId(url);
  if (!id || !metadata || doc.querySelector('.ad-showing, .ad-interrupting')) return null;
  const title = doc
    .querySelector('ytmusic-player-bar .title, ytmusic-track-info .ytmusicTrackInfoTitle')
    ?.textContent?.trim();
  const artist = metadata.artist.trim();
  if (!title || !artist || title !== metadata.title.trim()) return null;
  const players = [...doc.querySelectorAll<HTMLMediaElement>('video, audio')].filter(
    (player) => Number.isFinite(player.duration) && player.duration > 30 && player.readyState >= 3,
  );
  const active = players.filter((player) => !player.paused && !player.seeking && !player.ended);
  if (active.length > 1 || (!active.length && players.length !== 1)) return null;
  const player = active[0] ?? players[0];
  if (!player || !Number.isFinite(player.currentTime)) return null;
  const position = Math.min(player.duration, Math.max(0, player.currentTime));
  return {
    connectorId: 'youtube-music',
    kind: 'movie',
    rawTitle: title,
    creator: artist,
    url: 'https://music.youtube.com/watch?v=' + id,
    duration: player.duration,
    position,
    progress: position / player.duration,
    paused: player.paused || player.seeking || player.ended || player.muted || player.volume === 0,
    capturedAt: now,
  };
}
