import type { BackfillDependencies, BackfillEngine } from './backfill-contract';
import { installIdentityGraph, previewBackfill, verifyPreviewRevision } from './planner';

export { createMediaIdGraph } from './id-graph';

function executionPending(): never {
  throw new Error('CS-100 Slice 2: durable execution not implemented');
}

/** Read-only planner entrypoint. No durable run or queue operation exists in Slice 1. */
export function createBackfillEngine(dependencies: BackfillDependencies): BackfillEngine {
  return {
    installGraph: (evidence) => installIdentityGraph(dependencies.database, evidence),
    preview: (request) => previewBackfill(dependencies, request),
    async start(request, preview) {
      await verifyPreviewRevision(dependencies.database, request, preview);
      return executionPending();
    },
    async step() {
      return executionPending();
    },
    async checkpoint() {
      return executionPending();
    },
    async pause() {
      return executionPending();
    },
    async resume() {
      return executionPending();
    },
    async cancel() {
      return executionPending();
    },
  };
}
