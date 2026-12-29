import { isManualHistoryRecord } from '../manual-history-record';
import type {
  BackfillCheckpoint,
  BackfillDependencies,
  BackfillEngine,
  BackfillPreview,
  BackfillRequest,
  BackfillStatus,
  HistoryCursor,
} from './backfill-contract';
import {
  candidatePage,
  classifyCandidate,
  fenceKey,
  GRAPH_KEY,
  installIdentityGraph,
  localContext,
  previewBackfill,
  readFence,
  verifyPreviewRevision,
} from './planner';
import { createMediaIdGraph } from './id-graph';
import { readRequest } from '../ledger/database';
import type { LedgerJob } from '../ledger/ledger';
import { publishLedgerRevision } from '../ledger/revision';

export { createMediaIdGraph } from './id-graph';

interface RunRecord {
  key: string;
  version: 1;
  epoch: number;
  revision: number;
  graphVersion: number;
  endpointFingerprint: string;
  checkpoint: BackfillCheckpoint;
}

interface TargetRecord {
  key: string;
  runId: string;
  nextEligibleAt: number;
}

const runKey = (id: string) => 'cs-100:run:' + id;
const targetKey = (request: BackfillRequest) =>
  'cs-100:target:' + JSON.stringify([request.target.destinationId, request.target.accountId]);

function active(status: BackfillStatus): boolean {
  return status === 'running' || status === 'paused' || status === 'blocked';
}

/** Validate the durable source and graph fences inside the same transaction as writes. */
function checkFence(
  tx: IDBTransaction,
  revision: number,
  graphVersion: number,
  finish: (matches: boolean) => void,
): void {
  const meta = tx.objectStore('meta');
  readRequest(tx, meta.get('revision'), (current) => {
    readRequest(tx, meta.get(GRAPH_KEY), (graph) => {
      finish((current?.value ?? 0) === revision && (graph?.version ?? 0) === graphVersion);
    });
  });
}

function abortWithSignal(tx: IDBTransaction, signal?: AbortSignal): void {
  signal?.throwIfAborted();
  if (!signal) return;
  const abort = () => {
    try {
      tx.abort();
    } catch {
      // A committed transaction cannot be retroactively cancelled.
    }
  };
  signal.addEventListener('abort', abort, { once: true });
  const cleanup = () => signal.removeEventListener('abort', abort);
  tx.addEventListener('complete', cleanup, { once: true });
  tx.addEventListener('abort', cleanup, { once: true });
}

/** The ledger remains the only delivery owner; this engine commits intent, never network I/O. */
export function createBackfillEngine(dependencies: BackfillDependencies): BackfillEngine {
  const { database } = dependencies;

  function load(id: string): Promise<RunRecord | undefined> {
    return database.transact(['meta'], 'readonly', (tx, finish) => {
      readRequest(tx, tx.objectStore('meta').get(runKey(id)), finish);
    });
  }

  async function requireRun(id: string): Promise<RunRecord> {
    const record = await load(id);
    if (!record || record.version !== 1) throw new Error('Unknown backfill run');
    return record;
  }

  async function notify(revision: number): Promise<void> {
    try {
      await publishLedgerRevision(revision);
    } catch {
      // IDB committed; never turn an advisory notification failure into an enqueue retry.
    }
  }

  async function start(
    input: BackfillRequest,
    preview: BackfillPreview,
  ): Promise<BackfillCheckpoint> {
    const request = structuredClone(input);
    await verifyPreviewRevision(database, request, preview);
    const current = await previewBackfill(dependencies, request);
    if (
      current.revision !== preview.revision ||
      current.total !== preview.total ||
      JSON.stringify(current.counts) !== JSON.stringify(preview.counts)
    )
      throw new Error('Backfill preview changed; confirm again');
    const fence = await readFence(database);
    if (fenceKey(fence) !== current.revision) throw new Error('Backfill preview is stale');
    const context = await localContext(
      dependencies,
      request,
      createMediaIdGraph(fence.graph.evidence),
    );
    if (!context.authorized || !context.endpointFingerprint)
      throw new Error('Backfill destination not authorized');
    const id = crypto.randomUUID();
    const now = dependencies.now();
    const fingerprint = context.endpointFingerprint;
    return database.transact(['meta'], 'readwrite', (tx, finish) => {
      const meta = tx.objectStore('meta');
      checkFence(tx, fence.revision, fence.graph.version, (matches) => {
        if (!matches) throw new Error('Backfill preview is stale');
        const key = targetKey(request);
        readRequest(tx, meta.get(key), (target: TargetRecord | undefined) => {
          const save = () => {
            const checkpoint: BackfillCheckpoint = {
              id,
              request,
              status: current.counts.eligible ? 'running' : 'complete',
              enqueued: 0,
              nextEligibleAt: Math.max(now, target?.nextEligibleAt ?? 0),
            };
            meta.add({
              key: runKey(id),
              version: 1,
              epoch: 0,
              revision: fence.revision,
              graphVersion: fence.graph.version,
              endpointFingerprint: fingerprint,
              checkpoint,
            } satisfies RunRecord);
            meta.put({
              key,
              runId: id,
              nextEligibleAt: checkpoint.nextEligibleAt,
            } satisfies TargetRecord);
            finish(checkpoint);
          };
          if (!target) {
            save();
            return;
          }
          readRequest(tx, meta.get(runKey(target.runId)), (prior: RunRecord | undefined) => {
            if (prior && active(prior.checkpoint.status))
              throw new Error('A backfill run already owns this destination account');
            save();
          });
        });
      });
    });
  }

  /** CAS against the persisted run epoch makes concurrent steps and controls serializable. */
  async function changeStatus(
    id: string,
    status: 'paused' | 'cancelled' | 'blocked' | 'running',
    expected?: number,
  ): Promise<BackfillCheckpoint> {
    return database.transact(['meta'], 'readwrite', (tx, finish) => {
      const meta = tx.objectStore('meta');
      readRequest(tx, meta.get(runKey(id)), (run: RunRecord | undefined) => {
        if (!run) throw new Error('Unknown backfill run');
        if (
          !active(run.checkpoint.status) ||
          (expected !== undefined && expected !== run.epoch) ||
          (status === 'paused' && run.checkpoint.status !== 'running') ||
          (status === 'running' && run.checkpoint.status !== 'paused')
        ) {
          finish(run.checkpoint);
          return;
        }
        const checkpoint = { ...run.checkpoint, status };
        meta.put({ ...run, checkpoint, epoch: run.epoch + 1 });
        finish(checkpoint);
      });
    });
  }

  async function step(id: string, signal?: AbortSignal): Promise<BackfillCheckpoint> {
    signal?.throwIfAborted();
    const run = await requireRun(id);
    const { checkpoint } = run;
    if (checkpoint.status !== 'running') return checkpoint;
    const fence = await readFence(database);
    const graph = createMediaIdGraph(fence.graph.evidence);
    const context = await localContext(dependencies, checkpoint.request, graph);
    signal?.throwIfAborted();
    if (
      !context.authorized ||
      !context.destination ||
      context.endpointFingerprint !== run.endpointFingerprint ||
      fence.revision !== run.revision ||
      fence.graph.version !== run.graphVersion
    )
      return changeStatus(id, 'blocked', run.epoch);
    const now = dependencies.now();
    if (now < checkpoint.nextEligibleAt) return checkpoint;
    const page = await candidatePage(database, checkpoint.request, checkpoint.cursor);
    let cursor: HistoryCursor | undefined = checkpoint.cursor;
    let selected: ReturnType<typeof classifyCandidate>['projection'];
    let exhausted = page.length < checkpoint.request.pageSize;
    // One occurrence per pacing interval is conservative even if a provider permits larger batches.
    for (const [index, candidate] of page.entries()) {
      cursor = [candidate.event.createdAt, candidate.event.id];
      const decision = classifyCandidate(candidate, checkpoint.request.target, context);
      if (decision.bucket === 'eligible' && decision.projection) {
        selected = decision.projection;
        exhausted = exhausted && index === page.length - 1;
        break;
      }
    }
    const fresh = await localContext(dependencies, checkpoint.request, graph);
    signal?.throwIfAborted();
    if (
      !fresh.authorized ||
      fresh.endpointFingerprint !== run.endpointFingerprint ||
      JSON.stringify(fresh.config) !== JSON.stringify(context.config) ||
      JSON.stringify(fresh.blocks) !== JSON.stringify(context.blocks)
    )
      return changeStatus(id, 'blocked', run.epoch);
    const event = selected;
    const result = await database.transact<{
      checkpoint: BackfillCheckpoint;
      revision?: number;
    }>(['events', 'queue', 'receipts', 'meta'], 'readwrite', (tx, finish) => {
      abortWithSignal(tx, signal);
      const meta = tx.objectStore('meta');
      readRequest(tx, meta.get(run.key), (latest: RunRecord | undefined) => {
        if (!latest) throw new Error('Unknown backfill run');
        if (latest.epoch !== run.epoch || latest.checkpoint.status !== 'running') {
          finish({ checkpoint: latest.checkpoint });
          return;
        }
        checkFence(tx, run.revision, run.graphVersion, (matches) => {
          const block = () => {
            const blocked: BackfillCheckpoint = { ...checkpoint, status: 'blocked' };
            meta.put({ ...run, epoch: run.epoch + 1, checkpoint: blocked });
            finish({ checkpoint: blocked });
          };
          if (!matches) {
            block();
            return;
          }
          const key = targetKey(checkpoint.request);
          readRequest(tx, meta.get(key), (target: TargetRecord | undefined) => {
            if (!target || target.runId !== id) {
              block();
              return;
            }
            if (now < target.nextEligibleAt) {
              finish({ checkpoint });
              return;
            }
            signal?.throwIfAborted();
            const next: BackfillCheckpoint = {
              ...checkpoint,
              cursor,
              status: exhausted ? 'complete' : 'running',
              enqueued: checkpoint.enqueued + (event ? 1 : 0),
              nextEligibleAt: event ? now + checkpoint.request.pacingMs : checkpoint.nextEligibleAt,
            };
            if (!Number.isSafeInteger(next.nextEligibleAt)) throw new Error('Invalid pacing fence');
            const revision = run.revision + (event ? 1 : 0);
            const commit = () => {
              meta.put({ ...run, epoch: run.epoch + 1, revision, checkpoint: next });
              meta.put({ ...target, nextEligibleAt: next.nextEligibleAt });
              if (event) meta.put({ key: 'revision', value: revision });
              finish({ checkpoint: next, revision: event ? revision : undefined });
            };
            if (!event) {
              commit();
              return;
            }
            const events = tx.objectStore('events');
            readRequest(tx, events.get(event.id), (original) => {
              if (!original || isManualHistoryRecord(original))
                throw new Error('Backfill occurrence no longer eligible');
              const backendId = checkpoint.request.target.destinationId;
              const job: LedgerJob = {
                eventId: event.id,
                backendId,
                accountId: checkpoint.request.target.accountId,
                backfill: {
                  runId: id,
                  endpointFingerprint: run.endpointFingerprint,
                  resolved: event.resolved,
                },
                status: 'pending',
                attempts: 0,
                nextAttemptAt: now,
              };
              tx.objectStore('queue').add(job);
              events.put({
                ...original,
                status: 'queued',
                destinationIds: [...new Set([...(original.destinationIds ?? []), backendId])],
                nextAttemptAt: Math.min(original.nextAttemptAt ?? now, now),
              });
              commit();
            });
          });
        });
      });
    });
    if (result.revision !== undefined) await notify(result.revision);
    return result.checkpoint;
  }

  return {
    installGraph: (evidence) => installIdentityGraph(database, evidence),
    preview: (request) => previewBackfill(dependencies, request),
    start,
    step,
    async checkpoint(id) {
      return (await load(id))?.checkpoint;
    },
    pause: (id) => changeStatus(id, 'paused'),
    async resume(id) {
      const run = await requireRun(id);
      if (run.checkpoint.status !== 'paused') return run.checkpoint;
      const fence = await readFence(database);
      const graph = createMediaIdGraph(fence.graph.evidence);
      const context = await localContext(dependencies, run.checkpoint.request, graph);
      const status =
        context.authorized &&
        context.endpointFingerprint === run.endpointFingerprint &&
        fence.revision === run.revision &&
        fence.graph.version === run.graphVersion
          ? 'running'
          : 'blocked';
      return changeStatus(id, status, run.epoch);
    },
    cancel: (id) => changeStatus(id, 'cancelled'),
  };
}
