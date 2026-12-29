import { destinationObserver } from '../hardening/runtime';
import { executeDestination } from '../../backends/sdk-executor';
import type { ScrobbleEvent } from '../../types';
import { accountIdentityFor } from '../account-identity';
import { readRequest } from '../ledger/database';
import type { LedgerJob } from '../ledger/ledger';
import { isCancelledEvent, universalPreflight } from '../queue';
import { get, withStorageLock } from '../storage';
import {
  allowedCandidates,
  loadSitePolicies,
  siteCandidates,
  SITE_POLICY_KEY,
} from '../site-policy';
import { rateLimitScheduler } from '../sync/runtime-backoff';
import { advanceRevision, identity, notify, readCurrent, type Candidate } from './receipts';
import { triageAuditKey } from './records';
import type {
  TriageAudit,
  TriageDependencies,
  TriageRequest,
  TriageResult,
} from './triage-contract';

interface Reservation {
  event: ScrobbleEvent;
  revision: number;
}

export async function retryOnce(
  dependencies: TriageDependencies,
  candidate: Candidate,
  request: TriageRequest,
): Promise<TriageResult> {
  if (request.acknowledgeDuplicateRisk !== true) return { status: 'invalid' };
  const { database, ledger, destinations, now } = dependencies;
  const { eventId, backendId, accountId } = candidate.receipt;
  const adapter = destinations.find((entry) => entry.id === backendId);
  if (
    !accountId ||
    candidate.archive !== undefined ||
    candidate.receipt.claimToken?.startsWith('cs-102:') ||
    !adapter
  )
    return { status: 'blocked' };
  const key = triageAuditKey(eventId, request.target.version);
  const expected = identity(candidate);
  const token = 'cs-102:' + crypto.randomUUID();

  async function run(): Promise<TriageResult> {
    if (!adapter || !accountId) return { status: 'blocked' };
    const event = await ledger.getEvent(eventId);
    if (!event || isCancelledEvent(event)) return { status: 'stale' };
    if (!(await siteCandidates(event, [adapter])).length) return { status: 'blocked' };
    const at = now();
    const job: LedgerJob = {
      eventId,
      backendId,
      accountId,
      status: 'inflight',
      nextAttemptAt: at,
      attempts: candidate.receipt.attempts + 1,
      claimToken: token,
      claimedAt: at,
    };
    const observer = destinationObserver(eventId, backendId);
    const account = await universalPreflight(adapter, job, event, observer);
    if (!account) return { status: 'blocked' };
    const scheduler = await rateLimitScheduler(now, database);
    const scope = { destination: backendId, accountId };
    if ((await scheduler.blockedUntil(scope)) > now()) return { status: 'blocked' };
    const audit: TriageAudit = {
      action: 'retry_once',
      at,
      provenance: 'explicit-user',
      outcome: 'uncertain',
    };
    // Reserve an inflight claim and durable audit atomically. Never create a pending job.
    const reserved = await withStorageLock(SITE_POLICY_KEY, async () => {
      const policies = await loadSitePolicies().catch(() => undefined);
      if (!policies) return;
      return database.transact<Reservation | undefined>(
        ['events', 'receipts', 'queue', 'meta'],
        'readwrite',
        (tx, finish) => {
          const events = tx.objectStore('events');
          const meta = tx.objectStore('meta');
          const queue = tx.objectStore('queue');
          readRequest(tx, meta.get('migrationVersion'), (marker) => {
            if (marker?.value !== 1) throw new Error('Ledger migration not committed');
            readRequest(tx, events.get(eventId), (current: ScrobbleEvent | undefined) => {
              if (
                !current ||
                isCancelledEvent(current) ||
                allowedCandidates(current, [adapter], policies).length !== 1
              )
                return finish(undefined);
              readCurrent(tx, candidate, (receipt) => {
                if (!receipt || identity(receipt) !== expected) return finish(undefined);
                readRequest(tx, meta.get(key), (prior) => {
                  if (prior) return finish(undefined);
                  readRequest(tx, queue.get([eventId, backendId]), (existing) => {
                    if (existing) return finish(undefined);
                    queue.add(job);
                    tx.objectStore('receipts').delete([eventId, backendId]);
                    meta.add({ key, version: 1, audit, original: candidate.receipt });
                    const claimed: ScrobbleEvent = {
                      ...current,
                      status: 'queued',
                      undoUntil: undefined,
                      delivered: { ...current.delivered, [backendId]: 'inflight' },
                    };
                    events.put(claimed);
                    advanceRevision(tx, (revision) => finish({ event: claimed, revision }));
                  });
                });
              });
            });
          });
        },
      );
    });
    if (!reserved)
      return { status: (await siteCandidates(event, [adapter])).length ? 'stale' : 'blocked' };
    await notify(reserved.revision);

    const authorize = async () => {
      const owned = await database.transact<boolean>(['queue'], 'readonly', (tx, finish) => {
        readRequest(
          tx,
          tx.objectStore('queue').get([eventId, backendId]),
          (current: LedgerJob | undefined) =>
            finish(current?.status === 'inflight' && current.claimToken === token),
        );
      });
      if (
        !owned ||
        (await scheduler.blockedUntil(scope)) > now() ||
        !(await siteCandidates(reserved.event, [adapter])).length
      )
        return undefined;
      const active = await universalPreflight(adapter, job, reserved.event, observer);
      if (!active) return undefined;
      // Storage and IndexedDB cannot commit together. Check the generation again at dispatch.
      const latest = await accountIdentityFor(await get(`backends:${backendId}`));
      return latest === accountId && (await siteCandidates(reserved.event, [adapter])).length
        ? active
        : undefined;
    };
    const result = await executeDestination(
      adapter,
      reserved.event,
      account,
      authorize,
      observer,
      (header) => scheduler.defer(scope, header),
    );
    // Even a retryable or paused SDK response is terminal for an explicit single shot.
    const outcome =
      result.outcome === 'ok' ? 'ok' : result.outcome === 'failed' ? 'failed' : 'uncertain';
    const settled = await ledger.settle(eventId, backendId, token, {
      outcome,
      outcomeAt: now(),
      ...(outcome === 'ok' ? {} : { lastError: 'Manual retry did not confirm delivery' }),
    });
    if (!settled) return { status: 'stale' };
    await observer({ stage: 'settlement', outcome });
    await database.transact(['meta'], 'readwrite', (tx, finish) => {
      const meta = tx.objectStore('meta');
      readRequest(tx, meta.get(key), (record) => {
        if (record?.version === 1) meta.put({ ...record, audit: { ...audit, outcome } });
        finish(undefined);
      });
    });
    return { status: 'retried', outcome };
  }

  // Share the native drain lock so a live manual claim cannot be recovered as an orphan.
  if (typeof navigator !== 'undefined' && typeof navigator.locks?.request === 'function')
    return navigator.locks.request('omni:queue:drain', run);
  if (import.meta.env.MODE !== 'test') return { status: 'blocked' };
  return run();
}
