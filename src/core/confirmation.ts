import { get, set, update } from './storage';
import type { ResolvedMedia, ScrobbleEvent } from '../types';

/** Pending = low-confidence events waiting for a one-tap decision in the popup (CS-025). */
export async function listPending(): Promise<ScrobbleEvent[]> {
  const history = (await get('history')) ?? [];
  return history.filter((event) => event.status === 'needs-confirmation');
}

function aliasKey(rawTitle: string): string {
  return `alias:${rawTitle.toLowerCase().trim()}`;
}

/**
 * One-tap confirm: remember the mapping forever, flip the event back to queued so it is
 * delivered like any other, and keep history consistent.
 */
export async function confirmChoice(event: ScrobbleEvent, choice: ResolvedMedia): Promise<void> {
  const alias: ResolvedMedia = { ...choice, confidence: 1, source: 'user' };
  await set(aliasKey(event.state.rawTitle), alias);
  await update('history', (history) => {
    const current = history ?? [];
    return current.map((entry) => (entry.id === event.id ? { ...entry, status: 'queued' } : entry));
  });
  // Annotated so `status` stays the literal union rather than widening to `string`.
  const requeued: ScrobbleEvent = { ...event, status: 'queued', resolved: alias };
  await update('queue', (queue) => [...(queue ?? []), requeued]);
}

/**
 * "Not media": drop this pending event and remember the raw title so the same page never
 * asks again. The marker lives outside the alias map because it means "never resolve".
 */
export async function discardAsNotMedia(event: ScrobbleEvent): Promise<void> {
  await set(`not-media:${event.state.rawTitle.toLowerCase().trim()}`, true);
  await update('history', (history) => (history ?? []).filter((entry) => entry.id !== event.id));
}
