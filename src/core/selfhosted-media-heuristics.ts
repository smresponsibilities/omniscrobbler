type Platform = 'jellyfin' | 'plex' | 'audiobookshelf';
type MediaHint = Pick<MediaMetadata, 'title' | 'artist' | 'album'>;
export interface SelfHostedMediaSnapshot {
  platform: Platform;
  kind: 'video' | 'show' | 'audio';
  title: string;
  creator?: string;
  season?: number;
  episode?: number;
}

/**
 * Opted-in platform and exact origin only. Classifies player metadata, never playback or
 * eligibility for delivery. Unknown, hidden, or ambiguous UI must not produce a candidate.
 */
export function detectSelfHostedPlayer(
  doc: Pick<Document, 'querySelector'>,
  page: URL,
  permission: { readonly origin: string; readonly platform: Platform },
  media: MediaHint | null,
): SelfHostedMediaSnapshot | null {
  if (page.origin !== permission.origin || !['https:', 'http:'].includes(page.protocol) || !media)
    return null;
  const root =
    permission.platform === 'jellyfin'
      ? '.videoOsdBottom:not(.hide),.nowPlayingBar:not(.hide)'
      : permission.platform === 'plex'
        ? '[data-testid="miniPlayer"],[class*="AudioVideoPlayerView"]'
        : '#audiobookshelf-player,[data-cy="audio-player"]';
  const surface = doc.querySelector(root);
  if (!surface || surface.closest('[hidden],[aria-hidden="true"],.hide')) return null;
  const audio = !!surface.querySelector('audio:not([hidden])');
  const video = !!surface.querySelector('video:not([hidden])');
  if (audio === video || (permission.platform === 'audiobookshelf' && !audio)) return null;
  const title = media.title.trim().slice(0, 500);
  const creator = media.artist.trim().slice(0, 500) || undefined;
  if (!title) return null;
  const entry = { platform: permission.platform, title, creator };
  if (audio) return { ...entry, kind: 'audio' };
  const sequence = (title + ' ' + media.album.slice(0, 500)).match(
    /\bS(\d{1,2})\s*[:.-]?\s*E(\d{1,4})\b/i,
  );
  return sequence
    ? { ...entry, kind: 'show', season: Number(sequence[1]), episode: Number(sequence[2]) }
    : { ...entry, kind: 'video' };
}
