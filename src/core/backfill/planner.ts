import { isManualHistoryRecord } from '../manual-history-record';
import type { CapabilityDestination } from '../../backends/destination-contract';
import type { ScrobbleEvent } from '../../types';
import { blocklist, eventBlocked, type Blocklist } from '../blocklist';
import { readRequest, type LedgerDatabase } from '../ledger/database';
import type { LedgerJob, LedgerReceipt } from '../ledger/ledger';
import { archivedReceiptRange } from '../ledger/backfill-records';
import { destinationAccountPreflight } from '../queue';
import { get } from '../storage';
import type {
  BackfillDependencies,
  BackfillPreview,
  BackfillRequest,
  CanonicalIdentifier,
  HistoryCursor,
  IdentifierNamespace,
  IdentityEvidence,
  MediaIdGraph,
  MediaIdentifier,
  PreviewCounts,
} from './backfill-contract';
import { createMediaIdGraph, IDENTIFIER_NAMESPACES, instanceScope } from './id-graph';

export const GRAPH_KEY = 'cs-100:identity-graph';

interface GraphRecord {
  key: string;
  version: number;
  evidence: IdentityEvidence[];
}

interface PlannerFence {
  revision: number;
  graph: GraphRecord;
}

export interface BackfillCandidate {
  event: ScrobbleEvent;
  jobs: LedgerJob[];
  receipts: LedgerReceipt[];
}

type PreviewBucket = keyof PreviewCounts;
type MutableCounts = { -readonly [K in PreviewBucket]: number };

function emptyCounts(): MutableCounts {
  return {
    eligible: 0,
    alreadyDelivered: 0,
    skippedUnsupportedMedia: 0,
    skippedMissingId: 0,
    skippedAmbiguousId: 0,
    skippedDisabledOrUnauthorized: 0,
  };
}

export function validateBackfillRequest(request: BackfillRequest): void {
  if (
    !/^[a-z][a-z0-9-]{0,63}$/.test(request.target.destinationId) ||
    typeof request.target.accountId !== 'string' ||
    !request.target.accountId.trim() ||
    !Number.isSafeInteger(request.cutoff) ||
    request.cutoff < 0 ||
    !Number.isSafeInteger(request.pageSize) ||
    request.pageSize < 1 ||
    request.pageSize > 1000 ||
    !Number.isSafeInteger(request.pacingMs) ||
    request.pacingMs < 1
  )
    throw new Error('Invalid backfill request');
}

/** Explicit graph installation only. Preview never writes this record. */
export async function installIdentityGraph(
  database: LedgerDatabase,
  evidence: readonly IdentityEvidence[],
): Promise<void> {
  const snapshot = structuredClone([...evidence]);
  createMediaIdGraph(snapshot);
  await database.transact(['meta'], 'readwrite', (tx, finish) => {
    const meta = tx.objectStore('meta');
    readRequest(tx, meta.get(GRAPH_KEY), (previous: GraphRecord | undefined) => {
      const version = (previous?.version ?? 0) + 1;
      if (!Number.isSafeInteger(version)) throw new Error('Identity graph version exhausted');
      meta.put({ key: GRAPH_KEY, version, evidence: snapshot } satisfies GraphRecord);
      finish(undefined);
    });
  });
}

export function readFence(database: LedgerDatabase): Promise<PlannerFence> {
  return database.transact(['meta'], 'readonly', (tx, finish) => {
    const meta = tx.objectStore('meta');
    readRequest(tx, meta.get('migrationVersion'), (marker) => {
      if (marker?.value !== 1) throw new Error('Ledger migration not committed');
      readRequest(tx, meta.get('revision'), (revision) => {
        readRequest(tx, meta.get(GRAPH_KEY), (graph: GraphRecord | undefined) => {
          finish({
            revision: revision?.value ?? 0,
            graph: graph ?? { key: GRAPH_KEY, version: 0, evidence: [] },
          });
        });
      });
    });
  });
}

export function fenceKey(fence: PlannerFence): string {
  return JSON.stringify([fence.revision, fence.graph.version]);
}

/** One bounded indexed page and its actual receipts/jobs from a single readonly transaction. */
export function candidatePage(
  database: LedgerDatabase,
  request: BackfillRequest,
  before?: HistoryCursor,
): Promise<BackfillCandidate[]> {
  return database.transact(['events', 'queue', 'receipts', 'meta'], 'readonly', (tx, finish) => {
    const lower: IDBValidKey = [0];
    const cutoff: IDBValidKey = [request.cutoff, []];
    const upper = before ? [...before] : cutoff;
    const exclusive = before !== undefined;
    if (indexedDB.cmp(lower, upper) >= 0) {
      finish([]);
      return;
    }
    const range = IDBKeyRange.bound(lower, upper, false, exclusive);
    const events = tx.objectStore('events').index('byCreatedAt');
    const jobs = tx.objectStore('queue').index('byEventId');
    const receipts = tx.objectStore('receipts').index('byEventId');
    const page: BackfillCandidate[] = [];
    readRequest(tx, events.openCursor(range, 'prev'), (cursor) => {
      if (!cursor) {
        finish(page);
        return;
      }
      const event = cursor.value as ScrobbleEvent;
      readRequest(tx, jobs.getAll(IDBKeyRange.only(event.id)), (pending: LedgerJob[]) => {
        readRequest(
          tx,
          receipts.getAll(IDBKeyRange.only(event.id)),
          (outcomes: LedgerReceipt[]) => {
            readRequest(
              tx,
              tx.objectStore('meta').getAll(archivedReceiptRange(event.id)),
              (archived: Array<{ receipt: LedgerReceipt }>) => {
                page.push({
                  event,
                  jobs: pending,
                  receipts: [...outcomes, ...archived.map((row) => row.receipt)],
                });
                if (page.length >= request.pageSize) finish(page);
                else cursor.continue();
              },
            );
          },
        );
      });
    });
  });
}

function observations(event: ScrobbleEvent): MediaIdentifier[] {
  const result: MediaIdentifier[] = [];
  if (!event.resolved || event.resolved.kind !== event.state.kind) return result;
  const ids: Readonly<Record<string, unknown>> = event.resolved.ids;
  for (const namespace of IDENTIFIER_NAMESPACES) {
    const value = ids[namespace];
    if (value === undefined) continue;
    if (namespace === 'neodb' && typeof value === 'string') {
      const [scope, item, extra] = value.split('|');
      if (scope && item && extra === undefined) {
        result.push({ namespace, scope, value: item });
        continue;
      }
    }
    if (typeof value !== 'string' && typeof value !== 'number') {
      // A malformed supplied identifier cannot be silently discarded.
      result.push({ namespace, value: '' });
    } else result.push({ namespace, value });
  }
  return result;
}

function requiredAlternatives(
  destination: CapabilityDestination,
  event: ScrobbleEvent,
): readonly IdentifierNamespace[] {
  const kind = event.state.kind;
  switch (destination.id) {
    case 'trakt':
      return kind === 'show' ? ['trakt', 'tmdb', 'imdb', 'tvdb'] : ['trakt', 'tmdb', 'imdb'];
    case 'simkl':
      if (kind === 'movie') return ['simkl', 'imdb', 'tmdb'];
      if (kind === 'anime') return ['simkl', 'mal', 'anilist', 'tvdb', 'imdb', 'tmdb'];
      return ['simkl', 'tvdb', 'imdb', 'tmdb'];
    case 'anilist':
      return ['anilist'];
    case 'mal':
      return ['mal'];
    case 'kitsu':
      return ['kitsu'];
    case 'neodb':
      return ['neodb'];
    case 'hardcover':
      return ['hardcover'];
    case 'ryot':
      return ['tmdb'];
    default:
      return [];
  }
}

function validEpisode(event: ScrobbleEvent): boolean {
  return Number.isInteger(event.state.episode) && (event.state.episode ?? 0) > 0;
}

function validSeason(event: ScrobbleEvent): boolean {
  return Number.isInteger(event.state.season) && (event.state.season ?? -1) >= 0;
}

function validUnit(
  destination: CapabilityDestination,
  event: ScrobbleEvent,
  ids: readonly CanonicalIdentifier[],
  config: Record<string, unknown> | undefined,
): boolean {
  const { kind, chapter, volume } = event.state;
  switch (destination.id) {
    case 'ryot':
    case 'trakt':
      return kind !== 'show' || (validSeason(event) && validEpisode(event));
    case 'simkl':
      if (kind === 'movie') return true;
      return (
        validEpisode(event) &&
        (validSeason(event) ||
          (kind === 'anime' &&
            ids.some((id) => ['simkl', 'mal', 'anilist'].includes(id.namespace))))
      );
    case 'mal':
      return kind === 'anime'
        ? validEpisode(event)
        : Number.isInteger(chapter) && (chapter ?? 0) > 0;
    case 'anilist':
      return kind === 'anime'
        ? validEpisode(event)
        : Number.isFinite(chapter) && (chapter ?? 0) >= 1;
    case 'kosync': {
      try {
        const url = new URL(event.state.url);
        url.search = '';
        url.hash = '';
        if (url.username || url.password) return false;
        const mappings = config?.documentMappings as
          Record<string, { digest?: string; positions?: Record<string, string> }> | undefined;
        const mapping = mappings?.[url.href];
        const key = chapter !== undefined ? `chapter:${chapter}` : `volume:${volume}`;
        return Boolean(
          mapping?.digest &&
          /^[a-f0-9]{32}$/i.test(mapping.digest) &&
          mapping.positions?.[key]?.trim(),
        );
      } catch {
        return false;
      }
    }
    default:
      return true;
  }
}

export interface PlannerContext {
  destination: CapabilityDestination | undefined;
  authorized: boolean;
  endpointFingerprint?: string;
  config: Record<string, unknown> | undefined;
  blocks: Blocklist;
  graph: MediaIdGraph;
}

export type CandidateDecision = { bucket: PreviewBucket; projection?: ScrobbleEvent };

/** No provider I/O or history rewrite. Projection is an independent delivery candidate. */
export function classifyCandidate(
  candidate: BackfillCandidate,
  target: BackfillRequest['target'],
  context: PlannerContext,
): CandidateDecision {
  const { event } = candidate;
  const { destination, authorized, config, blocks, graph } = context;
  const blocked = (): CandidateDecision => ({ bucket: 'skippedDisabledOrUnauthorized' });
  if (!destination || !authorized || isManualHistoryRecord(event)) return blocked();
  if (!destination.supports.includes(event.state.kind))
    return { bucket: 'skippedUnsupportedMedia' };
  const receipts = candidate.receipts.filter((row) => row.backendId === target.destinationId);
  if (receipts.some((row) => row.accountId === target.accountId && row.outcome === 'ok'))
    return { bucket: 'alreadyDelivered' };
  if (
    (event.status === 'failed' && event.lastError === 'Cancelled by user') ||
    event.status === 'needs-confirmation' ||
    event.localReread ||
    event.alternateRelease ||
    event.releaseReview ||
    event.resolutionPending ||
    eventBlocked(event, blocks) ||
    candidate.jobs.some((job) => job.backendId === target.destinationId) ||
    receipts.some(
      (row) => !row.accountId || row.outcome === 'uncertain' || row.accountId === target.accountId,
    ) ||
    (!receipts.length && event.delivered[target.destinationId] !== undefined)
  )
    return blocked();

  const observed = observations(event);
  let ids: readonly CanonicalIdentifier[] = [];
  if (observed.length) {
    const lookup = graph.lookup(event.state.kind, observed, []);
    if (lookup.status === 'ambiguous') return { bucket: 'skippedAmbiguousId' };
    if (lookup.status !== 'resolved') return { bucket: 'skippedMissingId' };
    ids = lookup.identifiers;
  }
  const alternatives = requiredAlternatives(destination, event);
  const scope =
    typeof config?.instanceUrl === 'string' ? instanceScope(config.instanceUrl) : undefined;
  const accepted = ids.filter(
    (id) => alternatives.includes(id.namespace) && (id.namespace !== 'neodb' || id.scope === scope),
  );
  if (
    (destination.capabilities.needsResolution && !accepted.length) ||
    !validUnit(destination, event, ids, config)
  )
    return { bucket: 'skippedMissingId' };
  if (!event.resolved) return { bucket: 'eligible', projection: structuredClone(event) };

  const projection = structuredClone(event);
  if (projection.resolved) {
    for (const id of ids) {
      if (id.namespace === 'isbn') continue;
      if (id.namespace === 'neodb') {
        if (id.scope === scope) projection.resolved.ids.neodb = `${id.scope}|${id.value}`;
      } else {
        projection.resolved.ids[id.namespace] =
          id.namespace === 'imdb' ? id.value : Number(id.value);
      }
    }
  }
  return { bucket: 'eligible', projection };
}

export async function localContext(
  dependencies: BackfillDependencies,
  request: BackfillRequest,
  graph: MediaIdGraph,
): Promise<PlannerContext> {
  const destination = dependencies.destinations.find(
    (entry) => entry.id === request.target.destinationId,
  );
  const config = await get(`backends:${request.target.destinationId}`);
  const blocks = await blocklist();
  const account = destination
    ? await destinationAccountPreflight(destination, request.target.accountId)
    : undefined;
  // Backfill is new explicit intent; a legacy configured endpoint without approval is not enough.
  const approved =
    destination?.capabilities.endpointKind !== 'configured' ||
    typeof config?.approvedEndpointFingerprint === 'string';
  const digest = account
    ? await crypto.subtle.digest('SHA-256', new TextEncoder().encode(account.endpoint))
    : undefined;
  const endpointFingerprint = digest
    ? Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
    : undefined;
  return {
    destination,
    authorized: !!account && approved,
    endpointFingerprint,
    config,
    blocks,
    graph,
  };
}

export async function previewBackfill(
  dependencies: BackfillDependencies,
  input: BackfillRequest,
): Promise<BackfillPreview> {
  const request = structuredClone(input);
  validateBackfillRequest(request);
  const fence = await readFence(dependencies.database);
  const graph = createMediaIdGraph(fence.graph.evidence);
  const context = await localContext(dependencies, request, graph);
  const counts = emptyCounts();
  let total = 0;
  let before: HistoryCursor | undefined;
  for (;;) {
    const page = await candidatePage(dependencies.database, request, before);
    for (const candidate of page) {
      counts[classifyCandidate(candidate, request.target, context).bucket]++;
      total++;
    }
    if (fenceKey(await readFence(dependencies.database)) !== fenceKey(fence))
      throw new Error('Backfill preview invalidated by ledger or graph change');
    const tail = page.at(-1);
    if (!tail || page.length < request.pageSize) break;
    before = [tail.event.createdAt, tail.event.id];
  }
  const current = await localContext(dependencies, request, graph);
  if (
    current.authorized !== context.authorized ||
    JSON.stringify(current.config) !== JSON.stringify(context.config) ||
    JSON.stringify(current.blocks) !== JSON.stringify(context.blocks) ||
    fenceKey(await readFence(dependencies.database)) !== fenceKey(fence)
  )
    throw new Error('Backfill preview invalidated by authorization or ledger change');
  return { request, counts, total, revision: fenceKey(fence) };
}

export async function verifyPreviewRevision(
  database: LedgerDatabase,
  request: BackfillRequest,
  preview: BackfillPreview,
): Promise<void> {
  validateBackfillRequest(request);
  if (
    JSON.stringify(request) !== JSON.stringify(preview.request) ||
    fenceKey(await readFence(database)) !== preview.revision
  )
    throw new Error('Backfill preview is stale; preview again before confirming');
}
