import { browser } from 'wxt/browser';
import { registry } from '../../backends';
import type { ScrobbleEvent } from '../../types';
import { accountIdentityFor } from '../account-identity';
import { readRequest } from '../ledger/database';
import type { LedgerJob, LedgerReceipt } from '../ledger/ledger';
import { applicationLedger, applicationLedgerDatabase } from '../ledger/runtime';
import { fetchJsonWithTimeout } from '../net';
import { universalPreflight, destinationAccountPreflight } from '../queue';
import { get } from '../storage';
import type { Progress } from './reconcile-contract';
import { rateLimitScheduler } from './runtime-backoff';

const QUERY = 'query ($id: Int) { Media(id: $id) { mediaListEntry { progress status } } }';
const ENDPOINT = 'https://graphql.anilist.co/';
const BATCH = 5;

/** A bounded, read-only rotation over locally known, account-bound AniList items.
 * AniList has no updatedAt filter on MediaList, so this is a local scan cursor,
 * not a claim of a server-provided change feed or deletion log.
 */
export function selectAniListBatch(ids: readonly number[], cursor?: string): number[] {
  const ordered = [...new Set(ids)].sort((a, b) => a - b);
  const after = Number(cursor ?? '0');
  if (!Number.isSafeInteger(after) || after < 0) throw new Error('Invalid AniList scan cursor');
  const page = ordered.filter((id) => id > after).slice(0, BATCH);
  return page.length ? page : ordered.slice(0, BATCH);
}

export async function reconcileAniList(): Promise<boolean> {
  const adapter = registry.find((entry) => entry.id === 'anilist');
  const accountId = await accountIdentityFor(await get('backends:anilist'));
  if (!adapter || !accountId) return false;
  const scope = { destination: adapter.id, accountId };
  // Firefox WebExtension match patterns do not support explicit port numbers.
  // The request itself still uses the exact approved endpoint, including its port.
  const endpoint = new URL(ENDPOINT);
  const originPattern = endpoint.protocol + '//' + endpoint.hostname + '/*';
  const permitted = () => browser.permissions.contains({ origins: [originPattern] });
  const authorized = async () => {
    if (!(await permitted())) return undefined;
    const account = await destinationAccountPreflight(adapter, accountId);
    return account?.endpoint === ENDPOINT ? account : undefined;
  };
  if (!(await authorized())) return false;
  const ledger = await applicationLedger();
  const database = await applicationLedgerDatabase();
  const local = new Map<number, { event: ScrobbleEvent; progress: Progress }>();
  // The bounded snapshot fails closed rather than silently dropping history.
  for (const event of await ledger.historySnapshot(5000)) {
    const id = event.resolved?.ids.anilist;
    const unit = event.state.kind === 'anime' ? event.state.episode : event.state.chapter;
    if (
      typeof id !== 'number' ||
      !Number.isSafeInteger(id) ||
      id < 1 ||
      !adapter.supports.includes(event.state.kind) ||
      unit === undefined ||
      !Number.isFinite(unit) ||
      unit < 1 ||
      event.delivered.anilist !== 'ok'
    )
      continue;
    const receipt = await database.transact<LedgerReceipt | undefined>(
      ['receipts'],
      'readonly',
      (tx, finish) => {
        readRequest(tx, tx.objectStore('receipts').get([event.id, adapter.id]), finish);
      },
    );
    if (receipt?.accountId !== accountId || receipt.outcome !== 'ok') continue;
    const prior = local.get(id);
    if (prior && prior.event.createdAt >= event.createdAt) continue;
    local.set(id, {
      event,
      progress: { identity: String(id), position: Math.floor(unit), deleted: false },
    });
  }
  if (!local.size) return false;
  const scheduler = await rateLimitScheduler(Date.now, database, {
    preflight: async () => {
      const account = await authorized();
      return {
        enabled: Boolean(account),
        consent: Boolean(account),
        accountId: account?.accountId ?? '',
        approvedEndpoint: Boolean(account),
      };
    },
    localProgress: async () => [...local.values()].map((item) => item.progress),
    conflict: () => {},
    pull: async (_scope, cursor) => {
      const progress: Progress[] = [];
      const ids = selectAniListBatch([...local.keys()], cursor);
      for (const id of ids) {
        const item = local.get(id);
        if (!item) throw new Error('Missing local reconciliation item');
        const job: LedgerJob = {
          eventId: item.event.id,
          backendId: adapter.id,
          accountId,
          status: 'pending',
          attempts: 0,
          nextAttemptAt: 0,
        };
        const account = await universalPreflight(adapter, job, item.event);
        if (!account || account.endpoint !== ENDPOINT || !(await permitted()))
          throw new Error('Reconciliation authorization changed');
        const headers = new Headers(account.headers);
        headers.set('Content-Type', 'application/json');
        const init = {
          method: 'POST',
          headers,
          body: JSON.stringify({ query: QUERY, variables: { id } }),
        };
        if (adapter.requestPolicy?.(new URL(ENDPOINT), new URL(ENDPOINT), init) !== 'read')
          throw new Error('Unregistered reconciliation read');
        const result = await fetchJsonWithTimeout(fetch, ENDPOINT, init);
        if (result.response.status === 429) {
          await (
            await rateLimitScheduler(Date.now, database)
          ).defer(scope, result.response.headers.get('Retry-After') ?? '60');
          throw new Error('Reconciliation rate limited');
        }
        const body = result.body as
          | {
              errors?: unknown[];
              data?: { Media?: { mediaListEntry?: { progress?: number } | null } };
            }
          | undefined;
        const entry = body?.data?.Media?.mediaListEntry;
        if (
          !result.response.ok ||
          body?.errors?.length ||
          entry === undefined ||
          (entry !== null &&
            (typeof entry.progress !== 'number' ||
              !Number.isSafeInteger(entry.progress) ||
              entry.progress < 0))
        )
          throw new Error('Invalid reconciliation response');
        progress.push({
          identity: String(id),
          position: entry?.progress ?? 0,
          deleted: entry === null,
        });
      }
      return { watermark: String(ids.at(-1) ?? 0), progress };
    },
  });
  if (!(await scheduler.acquire(scope))) return false;
  return scheduler.reconcile(scope);
}

/** Read-only CS-102 projection; a remote conflict is not an uncertain mutation. */
export async function aniListConflictRows() {
  const adapter = registry.find((entry) => entry.id === 'anilist');
  const accountId = await accountIdentityFor(await get('backends:anilist'));
  if (!adapter || !accountId || !(await destinationAccountPreflight(adapter, accountId))) return [];
  const rows = await (await rateLimitScheduler()).conflicts({ destination: 'anilist', accountId });
  if ((await accountIdentityFor(await get('backends:anilist'))) !== accountId) return [];
  return rows.map(({ identity, base, local, remote, observedAt }) => ({
    identity,
    base,
    local,
    remote,
    observedAt,
  }));
}
