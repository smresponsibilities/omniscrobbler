import type { MediaState } from '../types';
import { readerViewportProgress } from '../connectors/generic-reading';

export const CUSTOM_VIDEO_KEY = 'custom-video:v1';
export interface CustomVideoRule {
  origin: string;
  path: string;
  titleSelector: string;
  playerSelector: string;
  kind?: 'movie' | 'manga' | 'novel';
  chapterSelector?: string;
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
    (value.kind === undefined ||
      value.kind === 'movie' ||
      value.kind === 'manga' ||
      value.kind === 'novel') &&
    (value.kind === 'manga' || value.kind === 'novel'
      ? typeof value.chapterSelector === 'string' &&
        value.chapterSelector.trim().length > 0 &&
        value.chapterSelector.length <= 300
      : value.chapterSelector === undefined) &&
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
        (rule.path === '/' ||
          parsed.pathname === rule.path ||
          parsed.pathname.startsWith(rule.path.endsWith('/') ? rule.path : rule.path + '/')),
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
    const rect = player.getBoundingClientRect();
    const style = doc.defaultView?.getComputedStyle(player);
    if (
      rect.width <= 0 ||
      rect.height <= 0 ||
      style?.visibility === 'hidden' ||
      style?.display === 'none'
    )
      return null;
    const position = Math.min(player.duration, player.currentTime);
    return {
      connectorId: 'custom-video',
      kind: 'movie',
      url,
      rawTitle: title,
      position,
      duration: player.duration,
      progress: position / player.duration,
      paused: player.paused || player.seeking || player.ended || player.readyState < 3,
      capturedAt: now,
    };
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

export function customConnectorId(rule: CustomVideoRule): 'custom-video' | 'custom-reader' {
  return rule.kind === 'manga' || rule.kind === 'novel' ? 'custom-reader' : 'custom-video';
}

export function customCaptureMatches(state: MediaState, rule?: CustomVideoRule): boolean {
  if (!rule) return state.connectorId !== 'custom-video' && state.connectorId !== 'custom-reader';
  return (
    state.connectorId === customConnectorId(rule) &&
    state.kind === (rule.kind ?? 'movie') &&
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
    const style = view.getComputedStyle(reader);
    const rect = reader.getBoundingClientRect();
    if (
      rect.width <= 0 ||
      style.display === 'none' ||
      style.visibility !== 'visible' ||
      style.opacity === '0' ||
      reader.closest('[hidden], [aria-hidden="true"]')
    )
      return null;
    if (
      rule.kind === 'manga'
        ? !Array.from(reader.querySelectorAll('img')).some(
            (img) => img.complete && img.naturalWidth > 0 && img.getBoundingClientRect().height > 0,
          )
        : (reader.textContent?.trim().length ?? 0) < 80
    )
      return null;
    const { progress, visible } = readerViewportProgress(
      rect,
      view.innerHeight,
      /^(auto|scroll)$/.test(style.overflowY) ? reader : undefined,
    );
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
