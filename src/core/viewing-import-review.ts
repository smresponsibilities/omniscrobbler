import { get, update } from './storage';

type ViewingSource = 'imports:netflix' | 'imports:prime-video' | 'imports:youtube';

export interface ViewingImportReview<Row> {
  readonly key: ViewingSource;
  readonly snapshot: string;
  readonly rows: readonly Row[];
}

// Extension storage may reorder the fields of plain activity rows during serialization.
function snapshot<Row>(rows: readonly Row[]) {
  return JSON.stringify(
    rows.map((row) =>
      Object.fromEntries(
        Object.entries(row as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)),
      ),
    ),
  );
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
    return { key, snapshot: snapshot(rows), rows };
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
      if (snapshot(current) !== reviewed.snapshot)
        throw new Error(
          'Viewing activity changed since this review. No rows changed. Review again.',
        );
      return change(current);
    });
  }

  async function applyReversible(incoming: readonly Row[], reviewed: ViewingImportReview<Row>) {
    let added = 0;
    let after: ViewingImportReview<Row> | undefined;
    let before: Row[] = [];
    await write(reviewed, (current) => {
      const result = merge(current, incoming);
      before = structuredClone([...current]);
      added = result.added;
      after = { key, snapshot: snapshot(result.rows), rows: result.rows };
      return result.rows;
    });
    return {
      added,
      undo: async () => {
        if (!after || !added) throw new Error('No viewing activity was added.');
        await write(after, () => before);
      },
    };
  }

  return {
    review,
    applyReversible,
    async apply(incoming: readonly Row[], reviewed: ViewingImportReview<Row>): Promise<number> {
      return (await applyReversible(incoming, reviewed)).added;
    },
    clear: (reviewed: ViewingImportReview<Row>) => write(reviewed, () => null),
  };
}
