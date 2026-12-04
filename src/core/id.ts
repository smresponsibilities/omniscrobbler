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

/** RFC 9562 UUIDv7. Keep legacy digests readable; only new occurrences use this ID. */
export function generateOccurrenceId(now = Date.now()): string {
  if (!Number.isSafeInteger(now) || now < 0 || now >= 2 ** 48) {
    throw new RangeError('Invalid UUIDv7 timestamp');
  }
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let timestamp = now;
  for (let i = 5; i >= 0; i--) {
    bytes[i] = timestamp % 256;
    timestamp = Math.floor(timestamp / 256);
  }
  bytes[6] = (bytes[6]! & 0x0f) | 0x70;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
