import type { ScrobbleEvent } from '../types';

/** The exact decision inputs. A later row may not inherit an already-reviewed provider match. */
export function confirmationSnapshot(event: ScrobbleEvent): string {
  return JSON.stringify([
    event.id,
    event.createdAt,
    event.status,
    event.state,
    event.reviewTitle,
    event.resolved,
    event.destinationIds,
    event.destinationUnits,
    event.capturedUnit,
    event.corrected,
    event.lastError,
    event.releaseReview,
    event.startedOnly,
    event.resolutionPending,
  ]);
}
