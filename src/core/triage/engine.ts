import { createInspector } from './inspector';
import { retryOnce } from './retry';
import { accountMatches, findCandidate, listReceipts, localAction, readAudit } from './receipts';
import type {
  TriageDependencies,
  TriageEngine,
  TriageRequest,
  TriageResult,
} from './triage-contract';

export function createTriageEngine(dependencies: TriageDependencies): TriageEngine {
  const { database, ledger, now } = dependencies;
  const inspector = createInspector(database, now);

  async function apply(request: TriageRequest): Promise<TriageResult> {
    if (
      !request ||
      !request.target ||
      !['confirm', 'dismiss', 'retry_once'].includes(request.action)
    )
      return { status: 'invalid' };
    const candidate = await findCandidate(database, request.target);
    if (
      !candidate ||
      !(await ledger.getEvent(request.target.eventId)) ||
      (await readAudit(database, request.target))
    )
      return { status: 'stale' };
    if (!(await accountMatches(candidate.receipt))) return { status: 'blocked' };
    if (request.action === 'retry_once') {
      return retryOnce(dependencies, candidate, request);
    }
    return localAction(database, candidate, request, now());
  }

  return {
    ...inspector,
    list: (limit, after) => listReceipts(database, limit, after),
    audit: (target) => readAudit(database, target),
    apply,
  };
}
