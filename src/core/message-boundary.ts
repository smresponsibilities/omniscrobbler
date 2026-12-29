import { MANUAL_HISTORY_CONNECTOR } from './manual-history-record';
import type { MediaState } from '../types';

export interface SenderBoundary {
  id?: string;
  url?: string;
  tab?: { id?: number; url?: string; incognito?: boolean };
  frameId?: number;
}

function httpOrigin(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 8192) return undefined;
  try {
    const url = new URL(value);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined;
    if (url.username || url.password) return undefined;
    return url.origin;
  } catch {
    return undefined;
  }
}

export function validMediaState(value: unknown): value is MediaState {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const state = value as Record<string, unknown>;
  const text = (field: unknown, cap: number) =>
    typeof field === 'string' && field.trim().length > 0 && field.length <= cap;
  const finite = (field: unknown, min: number, max: number) =>
    typeof field === 'number' && Number.isFinite(field) && field >= min && field <= max;
  if (
    !text(state.connectorId, 128) ||
    state.connectorId === MANUAL_HISTORY_CONNECTOR ||
    !text(state.rawTitle, 4096) ||
    typeof state.kind !== 'string' ||
    !['movie', 'show', 'anime', 'manga', 'novel'].includes(state.kind) ||
    !httpOrigin(state.url) ||
    typeof state.paused !== 'boolean' ||
    !finite(state.progress, 0, 1) ||
    !finite(state.capturedAt, 0, 2 ** 48 - 1) ||
    !Number.isInteger(state.capturedAt)
  )
    return false;
  for (const key of ['position', 'duration', 'season', 'episode', 'chapter', 'volume', 'year']) {
    if (state[key] !== undefined && !finite(state[key], 0, Number.MAX_SAFE_INTEGER)) return false;
  }
  if (state.live !== undefined && typeof state.live !== 'boolean') return false;
  if (
    state.live === true &&
    (state.connectorId !== 'youtube' ||
      state.kind !== 'movie' ||
      state.duration !== undefined ||
      state.progress !== 0)
  ) {
    return false;
  }
  if (
    state.mangaSeriesId !== undefined &&
    (state.connectorId !== 'mangadex' ||
      state.kind !== 'manga' ||
      typeof state.mangaSeriesId !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(state.mangaSeriesId))
  )
    return false;
  if (state.creator !== undefined && !text(state.creator, 4096)) return false;
  return true;
}

export function trustedContent(sender: SenderBoundary, extensionId: string, href: string): boolean {
  const origin = httpOrigin(href);
  return (
    sender.id === extensionId &&
    sender.tab?.incognito !== true &&
    Number.isInteger(sender.tab?.id) &&
    (sender.tab?.id ?? -1) >= 0 &&
    (sender.frameId === undefined || sender.frameId === 0) &&
    origin !== undefined &&
    httpOrigin(sender.tab?.url) === origin &&
    (sender.url === undefined || httpOrigin(sender.url) === origin)
  );
}

export function trustedUi(sender: SenderBoundary, extensionId: string, root: string): boolean {
  if (
    sender.id !== extensionId ||
    sender.tab?.incognito === true ||
    !sender.url ||
    (sender.frameId ?? 0) !== 0
  )
    return false;
  try {
    const source = new URL(sender.url);
    const base = new URL(root);
    if (
      source.protocol !== base.protocol ||
      source.host !== base.host ||
      !['/popup.html', '/options.html'].includes(source.pathname)
    )
      return false;
    // Options is a normal extension tab. Its browser-supplied document URL is
    // authoritative; a tab alone does not make it a content-script sender.
    if (sender.tab?.url !== undefined) {
      const tab = new URL(sender.tab.url);
      if (
        tab.protocol !== base.protocol ||
        tab.host !== base.host ||
        !['/popup.html', '/options.html'].includes(tab.pathname)
      )
        return false;
    }
    return true;
  } catch {
    return false;
  }
}
