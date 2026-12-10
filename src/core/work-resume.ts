import type { ScrobbleEvent } from '../types';
import type { LibraryWorkLink } from './journal';
import { libraryKey } from './library';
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
  const link = links.get(key);
  if (!link || link.kind !== event.state.kind) return;
  const prior = sources.get(key);
  if (prior && prior.event.createdAt >= event.createdAt) return;
  const url = safeResumeUrl(event);
  if (!url) return;
  sources.set(key, { key, editionId: link.editionId, event, url });
}
