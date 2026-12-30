import { playbackOn } from './playback-route';
import { renderedPlayerArea } from './player-visual-evidence';
import type { MediaState } from '../types';
import { visiblePdfPage } from './pdf-page-evidence';
import { renderedReaderProgress } from '../connectors/generic-reading';
import { catalogSiteForUrl } from './site-catalog';
import {
  FALLBACK_AUDIO_ID,
  FALLBACK_AUDIO_KIND,
  FALLBACK_AUDIO_PLAYER,
  FALLBACK_AUDIO_TITLE,
  inspectFallbackAudio,
  isLocalFallbackKind,
  isLocalFallbackConnector,
} from './fallback-audio';

import {
  inspectStructuredLocalFallback,
  isStructuredFallbackKind,
  STRUCTURED_READING_KIND,
  STRUCTURED_VIDEO_KIND,
  STRUCTURED_READING_ID,
  STRUCTURED_VIDEO_ID,
} from './structured-local-fallback';

export { CUSTOM_VIDEO_KEY } from './fallback-audio';
type OpenAudioKind = 'audio-shadow' | 'podcast-shadow';
export function usesOpenAudioRoot(kind: unknown): kind is OpenAudioKind {
  return kind === 'audio-shadow' || kind === 'podcast-shadow';
}
export interface CustomVideoRule {
  origin: string;
  path: string;
  titleSelector: string;
  playerSelector: string;
  kind?:
    | 'movie'
    | 'manga'
    | 'novel'
    | 'audio'
    | typeof FALLBACK_AUDIO_KIND
    | typeof STRUCTURED_READING_KIND
    | typeof STRUCTURED_VIDEO_KIND
    | OpenAudioKind
    | 'podcast'
    | 'audiobook'
    | 'article'
    | 'pdf';
  chapterSelector?: string;
  /** Optional single open shadow host on an exact local-only audio page. */
  shadowHostSelector?: string;
  /** Saved connector revision; every save of the same origin increments it. */
  version?: number;
  /** Changes on every save, including a delete followed by recreation at version one. */
  writeRevision?: string;
}

export function customOrigin(raw: string): string | undefined {
  try {
    const url = new URL(raw);
    if (
      !['https:', 'http:'].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.hostname === 'youtube.com' ||
      url.hostname.endsWith('.youtube.com')
    )
      return undefined;
    return url.origin;
  } catch {
    return undefined;
  }
}

export function validCustomRule(raw: unknown): raw is CustomVideoRule {
  if (!raw || typeof raw !== 'object') return false;
  const value = raw as CustomVideoRule;
  return (
    typeof value.origin === 'string' &&
    customOrigin(value.origin) === value.origin &&
    typeof value.path === 'string' &&
    value.path.length <= 500 &&
    /^\/[^?#\s]*$/.test(value.path) &&
    !value.path.includes('\\') &&
    !value.path.includes('**') &&
    (value.path.endsWith('/*')
      ? !value.path.slice(0, -2).includes('*')
      : !value.path.includes('*')) &&
    (value.writeRevision === undefined ||
      (typeof value.writeRevision === 'string' && /^[a-f0-9-]{36}$/.test(value.writeRevision))) &&
    (value.version === undefined ||
      (Number.isSafeInteger(value.version) && value.version >= 1 && value.version <= 1_000_000)) &&
    (value.kind === undefined ||
      value.kind === 'movie' ||
      value.kind === 'manga' ||
      value.kind === 'novel' ||
      value.kind === 'audio' ||
      (isLocalFallbackKind(value.kind) &&
        !catalogSiteForUrl(value.origin + value.path) &&
        value.origin.length + value.path.length <= 2000 &&
        (value.kind === FALLBACK_AUDIO_KIND
          ? value.titleSelector === FALLBACK_AUDIO_TITLE &&
            value.playerSelector === FALLBACK_AUDIO_PLAYER
          : value.titleSelector === 'script[type="application/ld+json"]' &&
            value.playerSelector ===
              (value.kind === STRUCTURED_READING_KIND ? 'article' : 'video[controls]'))) ||
      usesOpenAudioRoot(value.kind) ||
      value.kind === 'podcast' ||
      value.kind === 'audiobook' ||
      value.kind === 'article' ||
      value.kind === 'pdf') &&
    (!isLongformKind(value.kind) || value.path !== '/') &&
    (!isLongformKind(value.kind) || !value.path.endsWith('/*')) &&
    (value.kind === 'manga' || value.kind === 'novel'
      ? typeof value.chapterSelector === 'string' &&
        value.chapterSelector.trim().length > 0 &&
        value.chapterSelector.length <= 300
      : value.chapterSelector === undefined) &&
    // The new kind makes older builds fail closed rather than silently applying
    // these shadow-relative selectors to the light DOM after a downgrade.
    (usesOpenAudioRoot(value.kind)
      ? typeof value.shadowHostSelector === 'string' &&
        value.shadowHostSelector.trim().length > 0 &&
        value.shadowHostSelector.length <= 300
      : value.shadowHostSelector === undefined) &&
    [value.titleSelector, value.playerSelector].every(
      (selector) =>
        typeof selector === 'string' && selector.trim().length > 0 && selector.length <= 300,
    )
  );
}
export function customRules(raw: unknown): CustomVideoRule[] {
  if (raw === null || raw === undefined) return [];
  if (
    !Array.isArray(raw) ||
    raw.length > 50 ||
    !raw.every(validCustomRule) ||
    new Set(raw.map((rule) => rule.origin)).size !== raw.length
  )
    throw new Error('Invalid custom connector configuration.');
  return raw;
}
function pathMatches(pattern: string, pathname: string): boolean {
  if (pattern === '/') return true;
  if (pattern.endsWith('/*')) {
    const base = pattern.slice(0, -2);
    return pathname === base || pathname.startsWith(base + '/');
  }
  return (
    pathname === pattern || pathname.startsWith(pattern.endsWith('/') ? pattern : pattern + '/')
  );
}
export function matchingCustomRule(
  url: string,
  rules: readonly CustomVideoRule[],
): CustomVideoRule | undefined {
  try {
    const parsed = new URL(url);
    const origin = customOrigin(url);
    return rules.find(
      (rule) =>
        rule.origin === origin &&
        (isLongformKind(rule.kind)
          ? !parsed.search && !parsed.hash && parsed.pathname === rule.path
          : pathMatches(rule.path, parsed.pathname)),
    );
  } catch {
    return undefined;
  }
}
export function customSelectorsValid(
  doc: Pick<Document, 'querySelectorAll'>,
  rule: CustomVideoRule,
): boolean {
  try {
    doc.querySelectorAll(rule.titleSelector);
    doc.querySelectorAll(rule.playerSelector);
    if (rule.chapterSelector) doc.querySelectorAll(rule.chapterSelector);
    if (rule.shadowHostSelector) doc.querySelectorAll(rule.shadowHostSelector);
    return true;
  } catch {
    return false;
  }
}
export function readCustomVideo(
  doc: Document,
  url: string,
  rule: CustomVideoRule,
  now: number,
): MediaState | null {
  if (
    !matchingCustomRule(url, [rule]) ||
    !Number.isSafeInteger(now) ||
    now < 0 ||
    (rule.kind && rule.kind !== 'movie')
  )
    return null;
  try {
    const titles = doc.querySelectorAll(rule.titleSelector);
    const players = doc.querySelectorAll(rule.playerSelector);
    if (titles.length !== 1 || players.length !== 1) return null;
    const title = titles[0]?.textContent?.trim();
    const player = players[0] as HTMLVideoElement | undefined;
    if (
      !title ||
      title.length > 500 ||
      !player ||
      player.tagName !== 'VIDEO' ||
      !Number.isFinite(player.duration) ||
      player.duration < 5 ||
      !Number.isFinite(player.currentTime) ||
      player.currentTime < 0
    )
      return null;
    if (renderedPlayerArea(player) <= 0) return null;
    // Keep the older browser fallback. Current browsers also include ancestor state.
    if (typeof player.checkVisibility !== 'function') {
      const style = doc.defaultView?.getComputedStyle(player);
      if (
        style?.visibility === 'hidden' ||
        style?.visibility === 'collapse' ||
        style?.display === 'none'
      )
        return null;
    }
    const position = Math.min(player.duration, player.currentTime);
    return playbackOn(
      {
        connectorId: 'custom-video',
        kind: 'movie',
        url,
        rawTitle: title,
        position,
        duration: player.duration,
        progress: position / player.duration,
        paused: player.paused || player.seeking || player.ended || player.readyState < 3,
        capturedAt: now,
      },
      player,
    );
  } catch {
    return null;
  }
}

/** A selected chapter label must contain only a chapter number or an explicit chapter marker. */
export function explicitCustomChapter(value: string): number | undefined {
  const match = /^(?:(?:chapter|ch\.?|episode|ep\.?)\s*)?(\d+(?:\.\d+)?)$/i.exec(value.trim());
  const number = Number(match?.[1]);
  return Number.isFinite(number) && number > 0 && number <= 100000 ? number : undefined;
}

type LongformKind =
  | 'audio'
  | typeof FALLBACK_AUDIO_KIND
  | typeof STRUCTURED_READING_KIND
  | typeof STRUCTURED_VIDEO_KIND
  | OpenAudioKind
  | 'podcast'
  | 'audiobook'
  | 'article'
  | 'pdf';
export type LongformCategory = 'audio' | 'podcast' | 'audiobook' | 'article' | 'video';
export function isLongformKind(kind: unknown): kind is LongformKind {
  return (
    kind === 'audio' ||
    isLocalFallbackKind(kind) ||
    usesOpenAudioRoot(kind) ||
    kind === 'podcast' ||
    kind === 'audiobook' ||
    kind === 'article' ||
    kind === 'pdf'
  );
}
export function longformCategory(id: string): LongformCategory | undefined {
  if (id === FALLBACK_AUDIO_ID) return 'audio';
  if (id === STRUCTURED_READING_ID) return 'article';
  if (id === STRUCTURED_VIDEO_ID) return 'video';
  const kind = id.startsWith('custom-') ? id.slice(7) : undefined;
  return kind === 'audio' || kind === 'podcast' || kind === 'audiobook' || kind === 'article'
    ? kind
    : undefined;
}
export function isLongformConnector(id: string): boolean {
  return longformCategory(id) !== undefined || id === 'custom-pdf';
}
export function customConnectorId(rule: CustomVideoRule): string {
  if (rule.kind === FALLBACK_AUDIO_KIND) return FALLBACK_AUDIO_ID;
  if (rule.kind === STRUCTURED_READING_KIND) return STRUCTURED_READING_ID;
  if (rule.kind === STRUCTURED_VIDEO_KIND) return STRUCTURED_VIDEO_ID;
  if (rule.kind === 'audio-shadow') return 'custom-audio';
  if (rule.kind === 'podcast-shadow') return 'custom-podcast';
  if (isLongformKind(rule.kind)) return 'custom-' + rule.kind;
  return rule.kind === 'manga' || rule.kind === 'novel' ? 'custom-reader' : 'custom-video';
}
export function customMediaKind(rule: CustomVideoRule): MediaState['kind'] {
  return isLongformKind(rule.kind) ? 'movie' : (rule.kind ?? 'movie');
}

export function customCaptureMatches(
  state: MediaState,
  rule?: CustomVideoRule,
  fallbackRevision?: unknown,
): boolean {
  if (isLocalFallbackConnector(state.connectorId))
    return (
      !!rule &&
      isLocalFallbackKind(rule.kind) &&
      customConnectorId(rule) === state.connectorId &&
      typeof rule.writeRevision === 'string' &&
      rule.writeRevision === fallbackRevision &&
      !!matchingCustomRule(state.url, [rule]) &&
      state.kind === 'movie'
    );
  if (!rule || isLocalFallbackKind(rule.kind))
    return (
      state.connectorId !== 'custom-video' &&
      state.connectorId !== 'custom-reader' &&
      !isLongformConnector(state.connectorId)
    );
  return (
    state.connectorId === customConnectorId(rule) &&
    state.kind === customMediaKind(rule) &&
    (customConnectorId(rule) !== 'custom-reader' ||
      (typeof state.chapter === 'number' && state.chapter > 0 && state.chapter <= 100000))
  );
}

export function readCustomReader(
  doc: Document,
  url: string,
  rule: CustomVideoRule,
  now: number,
): MediaState | null {
  if (
    !matchingCustomRule(url, [rule]) ||
    !Number.isSafeInteger(now) ||
    now < 0 ||
    (rule.kind !== 'novel' && rule.kind !== 'manga') ||
    !rule.chapterSelector
  )
    return null;
  try {
    const titles = doc.querySelectorAll(rule.titleSelector);
    const chapters = doc.querySelectorAll(rule.chapterSelector);
    const readers = doc.querySelectorAll<HTMLElement>(rule.playerSelector);
    if (titles.length !== 1 || chapters.length !== 1 || readers.length !== 1) return null;
    const title = titles[0]?.textContent?.trim();
    const chapter = explicitCustomChapter(chapters[0]?.textContent ?? '');
    const reader = readers[0];
    const view = doc.defaultView;
    if (
      !title ||
      title.length > 500 ||
      chapter === undefined ||
      !reader ||
      !view ||
      reader === doc.body ||
      reader === doc.documentElement
    )
      return null;
    if (
      rule.kind === 'manga'
        ? !Array.from(reader.querySelectorAll('img')).some(
            (img) => img.complete && img.naturalWidth > 0 && renderedPlayerArea(img) > 0,
          )
        : (reader.textContent?.trim().length ?? 0) < 80
    )
      return null;
    const { progress, visible } = renderedReaderProgress(reader, view);
    return {
      connectorId: 'custom-reader',
      kind: rule.kind,
      url,
      rawTitle: title,
      chapter,
      progress,
      paused: !visible || doc.hidden || !doc.hasFocus(),
      capturedAt: now,
    };
  } catch {
    return null;
  }
}

/** R3 uses the existing heartbeat transport, but never enters the ordinary media ledger. */
export function readCustomLongform(
  doc: Document,
  url: string,
  rule: CustomVideoRule,
  now: number,
): MediaState | null {
  if (!isLongformKind(rule.kind) || !matchingCustomRule(url, [rule]) || !Number.isSafeInteger(now))
    return null;
  if (rule.kind === FALLBACK_AUDIO_KIND) {
    if (!rule.writeRevision) return null;
    const found = inspectFallbackAudio(rule.origin, rule.path, doc);
    return (
      found && {
        ...found,
        connectorId: FALLBACK_AUDIO_ID,
        kind: 'movie',
        url,
        progress: found.position / found.duration,
        capturedAt: now,
      }
    );
  }
  if (isStructuredFallbackKind(rule.kind)) {
    if (!rule.writeRevision) return null;
    const evidence = inspectStructuredLocalFallback(rule.origin, rule.path, rule.kind, doc);
    if (!evidence) return null;
    const base = {
      connectorId: customConnectorId(rule),
      kind: 'movie' as const,
      url,
      rawTitle: evidence.rawTitle,
      capturedAt: now,
    };
    if (rule.kind === STRUCTURED_VIDEO_KIND) {
      return evidence.duration === undefined || evidence.position === undefined
        ? null
        : {
            ...base,
            duration: evidence.duration,
            position: evidence.position,
            progress: evidence.position / evidence.duration,
            paused: evidence.paused,
          };
    }
    const article = doc.querySelector<HTMLElement>('article');
    if (!article || !doc.defaultView) return null;
    const { progress, visible } = renderedReaderProgress(article, doc.defaultView);
    return { ...base, progress, paused: evidence.paused || !visible };
  }
  try {
    let root: Document | ShadowRoot = doc;
    if (usesOpenAudioRoot(rule.kind)) {
      if (!rule.shadowHostSelector) return null;
      const hosts = doc.querySelectorAll(rule.shadowHostSelector);
      const host = hosts[0];
      if (hosts.length !== 1 || !host?.isConnected || host.shadowRoot?.mode !== 'open') return null;
      root = host.shadowRoot;
    }
    const titles = root.querySelectorAll(rule.titleSelector);
    const surfaces = root.querySelectorAll(rule.playerSelector);
    const title = titles[0]?.textContent?.trim();
    const surface = surfaces[0] as HTMLElement | undefined;
    if (titles.length !== 1 || surfaces.length !== 1 || !title || title.length > 500 || !surface)
      return null;
    const base = {
      connectorId: customConnectorId(rule),
      kind: 'movie' as const,
      url,
      rawTitle: title,
      capturedAt: now,
    };
    const inactive = doc.hidden || !doc.hasFocus();
    if (rule.kind === 'pdf') {
      if (inactive) return null;
      const evidence = visiblePdfPage(surface, doc);
      return evidence
        ? {
            ...base,
            position: evidence.page,
            duration: evidence.pages,
            progress: evidence.page / evidence.pages,
            paused: false,
          }
        : null;
    }
    if (rule.kind === 'article') {
      const view = doc.defaultView;
      if (
        !view ||
        surface === doc.body ||
        surface === doc.documentElement ||
        (surface.textContent?.trim().length ?? 0) < 200
      )
        return null;
      const { progress, visible } = renderedReaderProgress(surface, view);
      return { ...base, progress, paused: inactive || !visible };
    }
    if (surface.tagName !== 'AUDIO') return null;
    const audio = surface as HTMLAudioElement;
    // Do not infer general audio capture from detached players, EME or opaque media sources.
    if (rule.kind === 'audio' || usesOpenAudioRoot(rule.kind)) {
      if (!audio.isConnected || audio.mediaKeys !== null) return null;
      const source = new URL(audio.currentSrc);
      if (!['http:', 'https:'].includes(source.protocol) || source.username || source.password)
        return null;
    }
    if (
      !Number.isFinite(audio.duration) ||
      audio.duration < 30 ||
      audio.duration > 86400 ||
      !Number.isFinite(audio.currentTime) ||
      audio.currentTime < 0 ||
      audio.currentTime > audio.duration
    )
      return null;
    return {
      ...base,
      position: audio.currentTime,
      duration: audio.duration,
      progress: audio.currentTime / audio.duration,
      paused:
        inactive ||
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
