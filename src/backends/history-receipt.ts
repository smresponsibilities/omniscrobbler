import { HttpError } from '../core/queue';

type CountKey = 'movies' | 'episodes';

/** An HTTP 2xx is not enough to acknowledge an occurrence. */
export function verifyHistoryReceipt(
  value: unknown,
  countKey: CountKey,
  allowNoop = false,
): void {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Unconfirmed history response');
  }
  const receipt = value as {
    added?: Partial<Record<CountKey, number>>;
    updated?: Partial<Record<CountKey, number>>;
    not_found?: Record<string, unknown[]>;
  };
  const added = receipt.added?.[countKey];
  const updated = receipt.updated?.[countKey] ?? 0;
  const validCount = (count: unknown) =>
    typeof count === 'number' && Number.isInteger(count) && count >= 0;
  const missing = receipt.not_found;
  const validMissing =
    missing !== undefined &&
    missing !== null &&
    ['movies', 'shows', 'episodes'].every((key) => Array.isArray(missing[key]));
  if (
    missing &&
    Object.values(missing).some((items) => Array.isArray(items) && items.length > 0)
  ) {
    if (added === 0 && updated === 0) throw new HttpError(400, 'History identity not found');
    throw new Error('Ambiguous history response');
  }
  if (!validCount(added) || !validCount(updated)) {
    throw new Error('Unconfirmed history response');
  }
  if ((added ?? 0) + updated === 1) return;
  // Simkl explicitly documents a no-op when an item is already watched.
  if (allowNoop && added === 0 && updated === 0 && validMissing) return;
  throw new Error('Unconfirmed history response');
}
