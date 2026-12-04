import { trackHeartbeat } from './tracker';
import { enqueue, isCancelledEvent, withQueueState } from './queue';
import { resolveEvent, hasUsableId } from './resolver';
import { isNotMedia } from './resolver/cache';
import { connectedBackends } from '../backends';
import { blocklist, eventBlocked, isBlocked, parseBlocklist } from './blocklist';
import { get, update, withStorageLock } from './storage';
import type { Backend, MediaState, ScrobbleEvent } from '../types';

export interface HeartbeatDeps {
  candidates?: readonly Backend[];
  tabId?: number;
  canCapture?: () => Promise<boolean>;
}

async function finishLocal(event: ScrobbleEvent): Promise<void> {
  await withQueueState(async () => {
    await update('history', (current) =>
      (current ?? []).map((row) =>
        row.id === event.id && row.status === 'pending' && !isCancelledEvent(row)
          ? { ...row, resolutionPending: false }
          : row,
      ),
    );
  });
}

async function resolvePending(event: ScrobbleEvent, deps: HeartbeatDeps): Promise<ScrobbleEvent[]> {
  const result: { events: ScrobbleEvent[] } = { events: [] };
  await withStorageLock(`resolve-occurrence:${event.id}`, async () => {
    const current = ((await get('history')) ?? []).find((row) => row.id === event.id);
    if (
      !current ||
      current.status !== 'pending' ||
      !current.resolutionPending ||
      isCancelledEvent(current)
    )
      return;
    // A durable queue row may precede its history projection after a storage interruption.
    if (((await get('queue')) ?? []).some((row) => row.id === event.id)) return;
    if (eventBlocked(current, await blocklist())) {
      await finishLocal(current);
      return;
    }
    const candidates = await connectedBackends(deps.candidates);
    const supporting = candidates.filter((backend) =>
      backend.supports.includes(current.state.kind),
    );
    const resolution = await resolveEvent(current, {
      candidates: supporting,
      requirePending: true,
    });
    if (
      resolution.notMedia ||
      eventBlocked({ ...current, resolved: resolution.resolved }, await blocklist())
    ) {
      await withQueueState(async () => {
        await update('history', (history) =>
          (history ?? []).filter(
            (row) => row.id !== current.id || row.status !== 'pending' || isCancelledEvent(row),
          ),
        );
      });
      return;
    }
    if (resolution.needsConfirmation) {
      result.events = [current];
      return;
    }
    const targets = supporting.filter(
      (backend) =>
        backend.needsResolution === false ||
        (resolution.resolved !== undefined && hasUsableId(backend, resolution.resolved)),
    );
    if (!targets.length) {
      // A previously captured local-only row must not become an unsolicited send
      // when a new backend is connected in the future.
      await finishLocal(current);
      result.events = [current];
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
  const event = await trackHeartbeat(state, deps.tabId, deps.canCapture);
  if (!event) return [];
  return resolvePending(event, deps);
}
