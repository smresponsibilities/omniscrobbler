import type { ScrobbleEvent } from '../types';
import type { LibraryWorkLink } from './journal';
import { libraryKey } from './library';
import { canonicalLibraryLink } from './work-identity';
import { resumeSource } from '../ui/format';

export interface WorkResumeSource {
  key: string;
  editionId?: string;
  event: ScrobbleEvent;
  url: string;
}

/** Reopen only the original source, never translate positions across editions or providers. */
export function safeResumeUrl(event: ScrobbleEvent): string | undefined {
  const raw = resumeSource(event);
  if (!raw) return undefined;
  const url = new URL(raw);
  if (url.username || url.password) return undefined;
  // Unknown query/fragment parameters can hold access tokens. Do not reproduce them here.
  const host = url.hostname;
  if (
    ['www.youtube.com', 'youtube.com', 'm.youtube.com'].includes(host) &&
    url.pathname === '/watch' &&
    /^[A-Za-z0-9_-]{11}$/.test(url.searchParams.get('v') ?? '') &&
    url.protocol === 'https:'
  ) {
    const result = new URL('https://www.youtube.com/watch');
    result.searchParams.set('v', url.searchParams.get('v')!);
    const t = url.searchParams.get('t');
    if (t && /^\d{1,8}$/.test(t)) result.searchParams.set('t', t);
    return result.href;
  }
  const time = /^(?=.*\d)(?:\d{1,2}h)?(?:\d{1,2}m)?(?:\d{1,3}s)?$/;
  if (url.protocol === 'https:' && ['vimeo.com', 'www.vimeo.com'].includes(host)) {
    const path = url.pathname.replace(/\/$/, '');
    if (!/^\/\d+$/.test(path)) return undefined;
    const fragment = new URLSearchParams(url.hash.slice(1));
    if ([...fragment.keys()].some((key) => key !== 't')) return undefined;
    const t = fragment.get('t');
    if (t !== null && !time.test(t)) return undefined;
    return `https://${host}${path}${t ? `#t=${t}` : ''}`;
  }
  if (
    url.protocol === 'https:' &&
    ['www.twitch.tv', 'twitch.tv', 'm.twitch.tv'].includes(host) &&
    /^\/videos\/\d+\/?$/.test(url.pathname)
  ) {
    const t = url.searchParams.get('t');
    if (t !== null && !time.test(t)) return undefined;
    const result = new URL(`https://${host}${url.pathname}`);
    if (t) result.searchParams.set('t', t);
    return result.href;
  }
  if (url.search || url.hash) return undefined;
  return url.href;
}

export function collectResumeSource(
  sources: Map<string, WorkResumeSource>,
  links: ReadonlyMap<string, LibraryWorkLink>,
  event: ScrobbleEvent,
): void {
  if (event.lastError === 'Cancelled by user') return;
  const key = libraryKey(event);
  const link = links.get(key) ?? canonicalLibraryLink([...links.values()], key);
  if (!link || link.kind !== event.state.kind) return;
  const prior = sources.get(link.key);
  if (prior && prior.event.createdAt >= event.createdAt) return;
  const url = safeResumeUrl(event);
  if (!url) return;
  sources.set(link.key, { key: link.key, editionId: link.editionId, event, url });
}
