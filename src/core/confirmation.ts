import { enqueue, withQueueState } from './queue';
import { get, set, update } from './storage';
import { decisionKey, invalidateResolution } from './resolver/cache';
import type { ResolvedMedia, ScrobbleEvent } from '../types';

/** Pending = low-confidence events waiting for a one-tap decision in the popup (CS-025). */
export async function listPending(): Promise<ScrobbleEvent[]> {
  const history = (await get('history')) ?? [];
  return history.filter((event) => event.status === 'needs-confirmation');
}

/**
 * One-tap confirm: remember the mapping forever, flip the event back to queued so it is
 * delivered like any other, and keep history consistent.
 */
export async function confirmChoice(event: ScrobbleEvent, choice: ResolvedMedia): Promise<void> {
  const alias: ResolvedMedia = { ...choice, confidence: 1, source: 'user' };
  const requeued: ScrobbleEvent = { ...event, status: 'queued', resolved: alias };
  if (await enqueue(requeued, undefined, true, true)) {
    await set(decisionKey('alias', event.state), alias);
    await invalidateResolution(event.state);
  }
}

/**
 * "Not media": drop this pending event and remember the raw title so the same page never
 * asks again. The marker lives outside the alias map because it means "never resolve".
 */
export async function discardAsNotMedia(event: ScrobbleEvent): Promise<void> {
  await withQueueState(async () => {
    const current = (await get('history'))?.find((entry) => entry.id === event.id);
    if (current?.status !== 'needs-confirmation') return;
    // A confirmation may already have persisted a queue row before projection failed.
    if (((await get('queue')) ?? []).some((row) => row.id === current.id)) return;
    await set(decisionKey('not-media', current.state), true);
    await invalidateResolution(current.state);
    await update('history', (history) => (history ?? []).filter((entry) => entry.id !== event.id));
  });
}

export interface PositionCorrection {
  season?: number;
  episode?: number;
  chapter?: number;
}

export function correctionAliasKey(rawTitle: string): string {
  return `alias:correction:${rawTitle.toLowerCase().trim()}`;
}

/**
 * Remember a user correction for a raw page title as an alias (CS-077),
 * so subsequent scrobbles for that same page automatically apply it.
 */
export async function saveCorrection(
  rawTitle: string,
  correction: PositionCorrection,
): Promise<void> {
  await set(correctionAliasKey(rawTitle), correction);
}

export async function getCorrection(rawTitle: string): Promise<PositionCorrection | undefined> {
  return (await get(correctionAliasKey(rawTitle))) as PositionCorrection | undefined;
}
