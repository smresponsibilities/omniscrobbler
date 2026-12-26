/** Parse a civil day without accepting createDate rollover or an implicit local time zone. */
export function parseUtcDay(value: unknown): number | undefined {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const ms = Date.parse(value);
  if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== value) return undefined;
  return ms;
}

export function cutoffDay(day: string): number {
  const ms = parseUtcDay(day);
  if (ms === undefined) throw new Error('Choose a valid UTC cutoff date.');
  return ms;
}
