import { applicationLedger, usesLedger } from './ledger/runtime';
import { trackHeartbeat, type CaptureArbitration } from './tracker';
import { enqueue, isCancelledEvent, withQueueState } from './queue';
import { resolveEvent, hasUsableId } from './resolver';
import { isNotMedia } from './resolver/cache';
import { connectedBackends, registry } from '../backends';
import { siteCandidates } from './site-policy';
import { blocklist, eventBlocked, isBlocked, parseBlocklist } from './blocklist';
import { get, update, withStorageLock } from './storage';
import { applyUnitRule, loadUnitRules } from './unit-rules';
import { routeLearning } from './learning';
import { routeMusic } from './music-capture';
import { routeLongform } from './longform';
import type {
  Backend,
  MediaState,
  NowPlayingTransition,
  ResolvedMedia,
  ScrobbleEvent,
} from '../types';

export interface HeartbeatDeps {
  candidates?: readonly Backend[];
  tabId?: number;
  longformOwner?: string;
  /** Native window/tab interruption; never supplied by the content script. */
  longformAttentionInterruptedAt?: number;
  onAmbiguous?: () => void;
  onAdmitted?: (occurrenceId: string) => void;
  arbitration?: CaptureArbitration;
  canCapture?: () => Promise<boolean>;
  onDecision?: (decision: { shortPlayback: boolean; thresholdMet: boolean }) => void;
  onNowPlaying?: (transition: NowPlayingTransition) => Promise<void> | void;
}

/** Return the finalized row from the successful write, never the pre-resolution draft. */
async function finishLocal(
  event: ScrobbleEvent,
  resolved?: ResolvedMedia,
): Promise<ScrobbleEvent | undefined> {
  let finalized: ScrobbleEvent | undefined;
  const settle = (row: ScrobbleEvent | undefined) =>
    row?.status === 'pending' && row.resolutionPending && !row.startedOnly
      ? { ...row, resolutionPending: false, ...(resolved ? { resolved } : {}) }
      : undefined;
  if (usesLedger()) {
    const saved = await (
      await applicationLedger()
    ).mutate(event.id, (prior) => {
      finalized = prior.jobs.length || prior.receipts.length ? undefined : settle(prior.event);
      return finalized ? { ...prior, event: finalized } : null;
    });
    return saved ? finalized : undefined;
  }
  await withQueueState(async () => {
    if (((await get('queue')) ?? []).some((row) => row.id === event.id)) return;
    await update('history', (current) =>
      (current ?? []).map((row) => {
        if (row.id !== event.id) return row;
        finalized = settle(row);
        return finalized ?? row;
      }),
    );
  });
  return finalized;
}

async function resolvePending(event: ScrobbleEvent, deps: HeartbeatDeps): Promise<ScrobbleEvent[]> {
  const result: { events: ScrobbleEvent[] } = { events: [] };
  await withStorageLock(`resolve-occurrence:${event.id}`, async () => {
    const ledger = usesLedger() ? await applicationLedger() : undefined;
    const readCaptured = async () =>
      ledger
        ? ledger.getEvent(event.id)
        : ((await get('history')) ?? []).find((row) => row.id === event.id);
    const captured = await readCaptured();
    const receiptForReview = async () => {
      const row = await readCaptured();
      return row?.status === 'needs-confirmation' && !row.resolutionPending ? [row] : [];
    };
    if (
      !captured ||
      captured.status !== 'pending' ||
      !captured.resolutionPending ||
      captured.startedOnly ||
      isCancelledEvent(captured)
    )
      return;
    // A durable queue row may precede its history projection after a storage interruption.
    if (!ledger && ((await get('queue')) ?? []).some((row) => row.id === event.id)) return;
    const current = ledger ? applyUnitRule(captured, await loadUnitRules()) : captured;
    if (ledger && current !== captured) {
      const saved = await ledger.mutate(current.id, (prior) =>
        prior.event?.status === 'pending' &&
        prior.event.resolutionPending &&
        !prior.event.capturedUnit &&
        !prior.event.corrected &&
        !prior.event.reviewTitle &&
        !prior.jobs.length &&
        !prior.receipts.length &&
        !prior.archiveReceipts?.length
          ? { ...prior, event: { ...prior.event, ...current } }
          : null,
      );
      if (!saved) return;
    }
    if (eventBlocked(current, await blocklist())) {
      await finishLocal(current);
      return;
    }
    const eligible = await siteCandidates(current, deps.candidates ?? registry);
    if (!eligible.length) {
      const saved = await finishLocal(current);
      if (saved) result.events = [saved];
      return;
    }
    const candidates = await connectedBackends(eligible);
    const supporting = candidates.filter((backend) =>
      backend.supports.includes(current.state.kind),
    );
    if (ledger && current.reviewTitle) {
      // Explicit user correction requires review, even if a previous automatic match exists.
      // With no connected target, retain the title as a local correction instead.
      if (!supporting.length) {
        const saved = await finishLocal(current);
        if (saved) result.events = [saved];
        return;
      }
      const saved = await ledger.mutate(current.id, (prior) =>
        prior.event?.status === 'pending' &&
        prior.event.resolutionPending &&
        !prior.jobs.length &&
        !isCancelledEvent(prior.event)
          ? {
              ...prior,
              event: {
                ...prior.event,
                status: 'needs-confirmation',
                resolutionPending: false,
              },
            }
          : null,
      );
      if (saved) result.events = await receiptForReview();
      return;
    }
    const resolution = await resolveEvent(current, {
      candidates: supporting,
      requirePending: true,
    });
    if (
      resolution.notMedia ||
      eventBlocked({ ...current, resolved: resolution.resolved }, await blocklist())
    ) {
      if (ledger) {
        await ledger.mutate(current.id, (prior) =>
          prior.event?.status === 'pending' && !isCancelledEvent(prior.event)
            ? {
                ...prior,
                event: undefined,
                jobs: [],
                receipts: [],
                sessions: prior.sessions.map((row) => ({ ...row, scrobbled: true })),
              }
            : null,
        );
        return;
      }
      await withQueueState(async () => {
        await update('history', (history) =>
          (history ?? []).filter(
            (row) => row.id !== current.id || row.status !== 'pending' || isCancelledEvent(row),
          ),
        );
      });
      return;
    }
    if (resolution.ambiguous) deps.onAmbiguous?.();
    if (resolution.needsConfirmation || resolution.ambiguous) {
      result.events = await receiptForReview();
      return;
    }
    const targets = (await siteCandidates(current, supporting)).filter(
      (backend) =>
        backend.needsResolution === false ||
        (resolution.resolved !== undefined && hasUsableId(backend, resolution.resolved)),
    );
    if (!targets.length) {
      // A previously captured local-only row must not become an unsolicited send
      // when a new backend is connected in the future.
      const saved = await finishLocal(current, resolution.resolved);
      if (saved) result.events = [saved];
      return;
    }
    const queued: ScrobbleEvent = {
      ...current,
      ...(resolution.resolved ? { resolved: resolution.resolved } : {}),
      status: 'queued',
      resolutionPending: false,
      destinationIds: targets.map((backend) => backend.id),
    };
    const persisted = await enqueue(queued, undefined, true, false, true);
    if (persisted) result.events = [persisted];
  });
  return result.events;
}

/** Resume only interrupted captures from this version, never legacy local-only history. */
export async function resumePendingCaptures(deps: HeartbeatDeps = {}): Promise<void> {
  if (usesLedger()) {
    const ledger = await applicationLedger();
    let after: [number, string] | undefined;
    for (;;) {
      const page = await ledger.eventsByStatus('pending', 100, after);
      for (const row of page)
        if (row.resolutionPending && !isCancelledEvent(row))
          await resolvePending(row, deps).catch(() => {});
      if (page.length < 100) return;
      const tail = page.at(-1)!;
      after = [tail.createdAt, tail.id];
    }
  }
  for (const event of (await get('history')) ?? []) {
    if (event.status !== 'pending' || !event.resolutionPending || isCancelledEvent(event)) continue;
    await resolvePending(event, deps).catch(() => {});
  }
}

export async function handleHeartbeat(
  state: MediaState,
  deps: HeartbeatDeps = {},
): Promise<ScrobbleEvent[]> {
  const settings = await get('settings');
  if (isBlocked(state, parseBlocklist(settings?.blocklist)) || (await isNotMedia(state))) return [];
  if (
    await routeLongform(
      state,
      deps.longformOwner,
      deps.canCapture,
      deps.longformAttentionInterruptedAt,
    )
  )
    return [];
  if (await routeMusic(state, deps.arbitration?.occurrenceId, deps.canCapture)) return [];
  if (await routeLearning(state, deps.arbitration?.occurrenceId, deps.canCapture)) return [];
  const event = await trackHeartbeat(
    state,
    deps.tabId,
    deps.canCapture,
    deps.onDecision,
    deps.arbitration,
    deps.onNowPlaying,
    deps.onAdmitted,
  );
  if (!event) return [];
  return event.startedOnly ||
    event.localReread ||
    event.alternateRelease ||
    !event.resolutionPending
    ? [event]
    : resolvePending(event, deps);
}
