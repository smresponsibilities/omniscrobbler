/** Bound observed episode labels without inventing a whole provider episode. */
export function validObservedEpisode(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= 100000 &&
    Math.round(value * 1000) / 1000 === value
  );
}

export function observedEpisode(value: unknown): number | undefined {
  const raw = typeof value === 'string' ? value.trim() : undefined;
  if (raw !== undefined && !/^\d{1,6}(?:\.\d{1,3})?$/.test(raw)) return undefined;
  const number = raw === undefined ? value : Number(raw);
  return validObservedEpisode(number) ? number : undefined;
}

export function observedSeason(value: unknown): number | undefined {
  const raw = typeof value === 'string' ? value.trim() : undefined;
  if (raw !== undefined && !/^\d{1,6}$/.test(raw)) return undefined;
  const number = raw === undefined ? value : Number(raw);
  return validObservedEpisode(number) && Number.isSafeInteger(number) ? number : undefined;
}
