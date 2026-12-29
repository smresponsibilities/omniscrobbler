import { get, update } from './storage';

type ViewingSource = 'imports:netflix' | 'imports:prime-video' | 'imports:youtube';

export interface ViewingImportReview<Row> {
  readonly key: ViewingSource;
  readonly snapshot: string;
  readonly rows: readonly Row[];
}

/** One local review, bound to the exact rows visible to the user and the chosen provider. */
export function viewedActivityStore<Row>(
  key: ViewingSource,
  valid: (value: unknown) => value is Row,
  merge: (existing: readonly Row[], incoming: readonly Row[]) => { rows: Row[]; added: number },
) {
  const read = (value: unknown): Row[] => {
    if (value === undefined || value === null) return [];
    if (!Array.isArray(value) || value.length > 20_000 || !value.every(valid))
      throw new Error('Imported activity could not be read. Existing data was preserved.');
    return value;
  };

  async function review(): Promise<ViewingImportReview<Row>> {
    const rows = read(await get(key));
    return { key, snapshot: JSON.stringify(rows), rows };
  }

  async function write(
    reviewed: ViewingImportReview<Row>,
    change: (current: readonly Row[]) => Row[] | null,
  ): Promise<void> {
    if (!reviewed || reviewed.key !== key)
      throw new Error('Review this source before changing it.');
    // The realm-local fallback cannot protect a review from a second extension tab.
    if (typeof navigator === 'undefined' || typeof navigator.locks?.request !== 'function')
      throw new Error('Cross-context storage locking unavailable. No rows changed.');
    await update(key, (raw) => {
      const current = read(raw);
      if (JSON.stringify(current) !== reviewed.snapshot)
        throw new Error(
          'Viewing activity changed since this review. No rows changed. Review again.',
        );
      return change(current);
    });
  }

  return {
    review,
    async apply(incoming: readonly Row[], reviewed: ViewingImportReview<Row>): Promise<number> {
      let added = 0;
      await write(reviewed, (current) => {
        const result = merge(current, incoming);
        added = result.added;
        return result.rows;
      });
      return added;
    },
    clear: (reviewed: ViewingImportReview<Row>) => write(reviewed, () => null),
  };
}
