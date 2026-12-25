import type { ScrobbleEvent } from '../types';

export const UNIT_REVIEW_REQUIRED = 'destination-unit-conflict';
export const UNIT_NUMBER_REQUIRED = 'destination-unit-unmapped';
export const UNIT_SEASON_REQUIRED = 'destination-unit-season-unmapped';
export type UnitReviewReason =
  typeof UNIT_REVIEW_REQUIRED | typeof UNIT_NUMBER_REQUIRED | typeof UNIT_SEASON_REQUIRED;

export function requiresUnitReview(value: string | undefined): value is UnitReviewReason {
  return (
    value === UNIT_REVIEW_REQUIRED ||
    value === UNIT_NUMBER_REQUIRED ||
    value === UNIT_SEASON_REQUIRED
  );
}

// Match the review's source and destination identities again inside the ledger transaction.
export function unitReviewSnapshot(row: ScrobbleEvent): string {
  return JSON.stringify([
    row.id,
    row.createdAt,
    row.status,
    row.lastError,
    row.resolutionPending,
    row.startedOnly,
    row.reviewTitle,
    row.corrected,
    row.capturedUnit,
    row.state.kind,
    row.state.url,
    row.state.rawTitle,
    row.state.season,
    row.state.episode,
    row.resolved,
    row.destinationIds,
    row.delivered,
  ]);
}
