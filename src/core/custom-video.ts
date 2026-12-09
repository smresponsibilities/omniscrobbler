import type { MediaState } from '../types';

export const CUSTOM_VIDEO_KEY = 'custom-video:v1';
export interface CustomVideoRule {
  origin: string;
  path: string;
  titleSelector: string;
  playerSelector: string;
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
  if (!matchingCustomRule(url, [rule]) || !Number.isSafeInteger(now) || now < 0) return null;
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
