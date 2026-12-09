import type { ObservedListen } from './music-observation';
import type { ListenReceipt } from './listenbrainz-delivery';

const MAX_AGE = 8 * 60 * 60 * 1000;
const MIN_GAP = 15000;
const MAX_ATTEMPTS = 100;
const MAX_BACKLOG = 10;

export interface MusicAutoDependencies {
  listens: () => Promise<ObservedListen[]>;
  receipts: () => Promise<ListenReceipt[]>;
  send: (
    id: string,
    signal: AbortSignal,
    guard: () => Promise<void>,
  ) => Promise<ListenReceipt['outcome']>;
  canContinue?: () => Promise<void>;
  now?: () => number;
  status: (active: boolean, message: string) => void;
}

/** Memory-only authorization window. Never backfill or replay a receipt. */
export function musicAutoSession(deps: MusicAutoDependencies) {
  const now = deps.now ?? Date.now;
  const started = now();
  const controller = new AbortController();
  let active = true;
  let busy = false;
  let attempts = 0;
  let next = started;
  let last = started;
  function stop(message = 'Automatic delivery stopped.') {
    if (!active) return;
    active = false;
    controller.abort();
    deps.status(false, message);
  }
  async function tick() {
    if (!active || busy) return;
    const at = now();
    if (at < last || at - started >= MAX_AGE || attempts >= MAX_ATTEMPTS) {
      stop('Automatic delivery session expired. Review and authorize a new session.');
      return;
    }
    last = at;
    if (at < next) return;
    busy = true;
    try {
      const guard = async () => {
        controller.signal.throwIfAborted();
        await deps.canContinue?.();
        controller.signal.throwIfAborted();
        const current = now();
        if (current < last || current - started >= MAX_AGE)
          throw new Error('Automatic delivery session expired.');
        last = current;
      };
      await guard();
      const [rows, receipts] = await Promise.all([deps.listens(), deps.receipts()]);
      if (!active) return;
      const delivered = new Set(receipts.map((receipt) => receipt.id));
      const pending = rows
        .filter(
          (row) =>
            Number.isSafeInteger(row.listenedAt) &&
            row.listenedAt > started &&
            row.listenedAt <= at &&
            !delivered.has(row.id),
        )
        .sort((a, b) => a.listenedAt - b.listenedAt || a.id.localeCompare(b.id));
      if (pending.length > MAX_BACKLOG) {
        stop('Too many pending listens. Review them manually; nothing was replayed.');
        return;
      }
      const row = pending[0];
      if (!row) return;
      await guard();
      attempts++;
      const outcome = await deps.send(row.id, controller.signal, guard);
      if (!active) return;
      if (outcome !== 'accepted') {
        stop('Delivery ' + outcome + '. Automatic delivery stopped; check your provider history.');
        return;
      }
      const finished = now();
      if (finished < last || finished - started >= MAX_AGE) {
        stop('Automatic delivery session expired. Review and authorize a new session.');
        return;
      }
      last = finished;
      next = finished + MIN_GAP;
      deps.status(true, attempts + ' new listen(s) accepted during this session.');
    } catch {
      stop('Automatic delivery stopped after a storage, permission or network error.');
    } finally {
      busy = false;
    }
  }
  return { tick, stop };
}
