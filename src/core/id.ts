import type { MediaKind } from '../types';

/** The identity fields ARCHITECTURE.md section 6 hashes into a scrobble id. */
export interface EventIdentity {
  kind: MediaKind;
  title: string;
  season?: number;
  episode?: number;
  chapter?: number;
}

const encoder = new TextEncoder();

function dayBucket(createdAtMs: number): string {
  // toISOString is always UTC, so the day bucket rolls at UTC midnight everywhere.
  return new Date(createdAtMs).toISOString().slice(0, 10);
}

/**
 * Stable SHA-256 hex digest over `kind | canonicalTitle | season | episode | chapter |
 * UTC day bucket`. Re-watching tomorrow produces a new id; retries and double triggers
 * within a day collapse into one.
 */
export async function scrobbleEventId(identity: EventIdentity, createdAt: number): Promise<string> {
  const parts = [
    identity.kind,
    identity.title,
    identity.season ?? '',
    identity.episode ?? '',
    identity.chapter ?? '',
    dayBucket(createdAt),
  ];
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(parts.join('|')));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}
