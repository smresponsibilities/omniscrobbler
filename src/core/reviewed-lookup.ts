import { blocklist, eventBlocked } from './blocklist';
import { hasDataConsent } from './data-consent';
import { applicationLedger, usesLedger } from './ledger/runtime';
import { isLocalOnlyOccurrence } from './media-identity';
import { siteCandidates } from './site-policy';
import { get } from './storage';
import type { Backend, ResolvedMedia, ScrobbleEvent } from '../types';

/** Manual and automatic candidate previews in the popup share the same privacy boundary. */
export async function searchReviewedCandidates(
  reviewed: ScrobbleEvent,
  query: string,
  destinations: readonly Backend[],
  stillCurrent: () => boolean,
): Promise<ResolvedMedia[]> {
  const reviewedState = JSON.stringify(reviewed.state);
  const reviewTitle = reviewed.reviewTitle;
  const order = await siteCandidates(reviewed, destinations);

  async function allowed(backend: Backend): Promise<boolean> {
    if (!stillCurrent()) return false;
    try {
      if (!(await hasDataConsent('tracker'))) return false;
      const latest = usesLedger()
        ? await (await applicationLedger()).getEvent(reviewed.id)
        : (await get('history'))?.find((event) => event.id === reviewed.id);
      if (
        !latest ||
        latest.status !== 'needs-confirmation' ||
        latest.createdAt !== reviewed.createdAt ||
        latest.reviewTitle !== reviewTitle ||
        latest.releaseReview === 'unreviewed' ||
        latest.releaseReview === 'kept-local' ||
        isLocalOnlyOccurrence(latest) ||
        JSON.stringify(latest.state) !== reviewedState ||
        eventBlocked(latest, await blocklist())
      ) {
        return false;
      }
      return (await siteCandidates(latest, [backend])).length === 1 && stillCurrent();
    } catch {
      return false;
    }
  }

  for (const backend of order) {
    if (!(await allowed(backend))) continue;
    if (!(await backend.isConnected().catch(() => false)) || !(await allowed(backend))) continue;
    try {
      const choices = (await backend.search(query, reviewed.state.kind)).filter(
        (choice) => choice.kind === reviewed.state.kind && Object.keys(choice.ids).length > 0,
      );
      // The request cannot be recalled. Do not offer its results if consent or scope changed.
      if (choices.length && (await allowed(backend))) return choices.slice(0, 20);
    } catch {
      // A failed request may fall through, but it does not authorize the next destination.
    }
  }
  return [];
}
