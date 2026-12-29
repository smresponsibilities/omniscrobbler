import type { ScrobbleEvent } from '../types';
import { sourceMediaKey } from './media-identity';

/** The title decision, not the moving playback clock, is the optimistic concurrency scope. */
export function startTitleReviewSnapshot(event: ScrobbleEvent): string {
  const state = event.state;
  return JSON.stringify([
    event.id,
    event.createdAt,
    event.status,
    event.startedOnly === true,
    event.resolutionPending === true,
    state.kind,
    state.connectorId,
    sourceMediaKey(state) ?? state.url,
    state.rawTitle,
    state.season,
    state.episode,
    state.chapter,
    event.reviewTitle ?? null,
  ]);
}

/** Opaque internal extension proof; never put a peer's saved title or this token in the toast DOM. */
export async function startTitleReviewToken(snapshot: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(snapshot));
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function validStartTitleReviewToken(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
}
