import { readRequest } from './database';

const SESSION_ONLY = 'revision:session-only';

interface SessionOnlyHint {
  key: typeof SESSION_ONLY;
  ledgerRevision: number;
  projectedRevision: number;
}

/** A hint holds only for its exact global revision. Old and other writers invalidate it normally. */
function effectiveProjection(revision: number, value: unknown): number {
  if (typeof value !== 'object' || !value) return revision;
  const hint = value as Partial<SessionOnlyHint>;
  return hint.ledgerRevision === revision &&
    typeof hint.projectedRevision === 'number' &&
    Number.isSafeInteger(hint.projectedRevision) &&
    hint.projectedRevision >= 1 &&
    hint.projectedRevision <= revision
    ? hint.projectedRevision
    : revision;
}

/** Session checkpoints alone cannot change the event/job/receipt stores read by exporters. */
export function advanceSessionOnlyRevision(
  tx: IDBTransaction,
  priorRevision: number,
  finish: (revision: number) => void,
): void {
  const meta = tx.objectStore('meta');
  readRequest(tx, meta.get(SESSION_ONLY), (prior) => {
    const revision = priorRevision + 1;
    const hint: SessionOnlyHint = {
      key: SESSION_ONLY,
      ledgerRevision: revision,
      projectedRevision: effectiveProjection(priorRevision, prior),
    };
    meta.put(hint);
    meta.put({ key: 'revision', value: revision });
    finish(revision);
  });
}

export function readProjectionRevision(tx: IDBTransaction, finish: (revision: number) => void) {
  const meta = tx.objectStore('meta');
  readRequest(tx, meta.get('revision'), (row) => {
    if (!Number.isSafeInteger(row?.value) || row.value < 1)
      throw new Error('Invalid ledger revision');
    readRequest(tx, meta.get(SESSION_ONLY), (hint) => finish(effectiveProjection(row.value, hint)));
  });
}
