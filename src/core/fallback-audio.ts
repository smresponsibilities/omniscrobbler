import {
  isStructuredFallbackKind,
  STRUCTURED_READING_ID,
  STRUCTURED_VIDEO_ID,
} from './structured-local-fallback';

export function isLocalFallbackKind(kind: unknown): boolean {
  return kind === FALLBACK_AUDIO_KIND || isStructuredFallbackKind(kind);
}

export function isLocalFallbackConnector(id: string): boolean {
  return id === FALLBACK_AUDIO_ID || id === STRUCTURED_READING_ID || id === STRUCTURED_VIDEO_ID;
}

export const CUSTOM_VIDEO_KEY = 'custom-video:v1';
export const FALLBACK_AUDIO_KIND = 'audio-fallback' as const;
export const FALLBACK_AUDIO_ID = 'local-audio-fallback';
export const FALLBACK_AUDIO_TITLE = 'h1';
export const FALLBACK_AUDIO_PLAYER = 'audio[controls]';

/**
 * This function also runs as a one-shot preview in an already-authorized tab.
 * Keep it self-contained, without evaluating scripts or accessing player-network data.
 */
export function inspectFallbackAudio(origin: string, path: string, doc: Document = document) {
  try {
    const page = new URL(doc.URL);
    if (
      page.origin !== origin ||
      page.pathname !== path ||
      page.search ||
      page.hash ||
      page.username ||
      page.password ||
      !['http:', 'https:'].includes(page.protocol)
    )
      return null;
    const titles = doc.querySelectorAll('h1');
    const players = doc.querySelectorAll('audio, video');
    const audio = players[0] as HTMLAudioElement | undefined;
    const rawTitle = titles[0]?.textContent?.trim();
    if (
      titles.length !== 1 ||
      !rawTitle ||
      rawTitle.length > 500 ||
      players.length !== 1 ||
      audio?.tagName !== 'AUDIO' ||
      audio.ownerDocument !== doc ||
      !audio.isConnected ||
      !audio.controls ||
      audio.loop ||
      audio.autoplay ||
      audio.mediaKeys !== null ||
      audio.srcObject !== null ||
      audio.closest('[hidden], [aria-hidden="true"]') ||
      audio.checkVisibility?.({
        contentVisibilityAuto: true,
        opacityProperty: true,
        visibilityProperty: true,
      }) !== true ||
      !Number.isFinite(audio.duration) ||
      audio.duration < 30 ||
      audio.duration > 86400 ||
      !Number.isFinite(audio.currentTime) ||
      audio.currentTime < 0 ||
      audio.currentTime > audio.duration
    )
      return null;
    const source = new URL(audio.currentSrc);
    if (!['http:', 'https:'].includes(source.protocol) || source.username || source.password)
      return null;
    return {
      rawTitle,
      position: audio.currentTime,
      duration: audio.duration,
      paused:
        doc.hidden ||
        !doc.hasFocus() ||
        audio.paused ||
        audio.seeking ||
        audio.ended ||
        audio.muted ||
        audio.volume === 0 ||
        audio.readyState < 3,
    };
  } catch {
    return null;
  }
}
