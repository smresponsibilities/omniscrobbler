import { browser } from 'wxt/browser';
import { affectsLedger, LEDGER_CHANNEL, LEDGER_REVISION_KEY } from './ledger/revision';
import { applicationLedger, historySnapshot, queueProjection, usesLedger } from './ledger/runtime';
import type { ResolvedMedia, ScrobbleEvent, TrackerSession } from '../types';

// ponytail: in-memory promise chain serialized per active key; settled chains are automatically
// pruned so distinct dynamic keys (resolve:/alias:/backends:) do not retain memory indefinitely.
const chains = new Map<string, Promise<unknown>>();

/** Number of currently active (in-flight) promise chains across all keys. */
export function activeChainsCount(): number {
  return chains.size;
}

/**
 * Value type for each storage key in ARCHITECTURE.md section 9. Only queue, history,
 * resolve and alias have real contracts today (src/types.ts); settings, connectors and
 * backends:<id> tighten to their own shapes when the tickets that own them land.
 *
 * The progress maps under `backends:<id>:progress` are typed explicitly because they are
 * keyed by numeric media id rather than by a storage key.
 */
export interface SettingsStorage {
  notificationMode?: 'all' | 'completion-only';
  /** Per-destination opt-in for explicit provider now-playing calls; absent is off. */
  nowPlaying?: Record<string, boolean>;
  thresholds?: {
    videoThreshold?: number;
    minDurationSeconds?: number;
    readingThreshold?: number;
    readingDwellSeconds?: number;
  };
  blocklist?: { titles: string[]; sites: string[] };
  logger?: {
    enabled?: boolean;
    level?: 'debug' | 'info' | 'warn' | 'error';
    logUrls?: boolean;
  };
  [key: string]: unknown;
}

export type StorageValue<K> = K extends 'settings'
  ? SettingsStorage
  : K extends 'credentials:llm'
    ? { apiKey: string; baseUrl?: string }
    : K extends 'connectors'
      ? Record<string, boolean>
      : K extends `backends:${string}:progress`
        ? Record<number, number>
        : K extends `backends:${string}`
          ? Record<string, unknown>
          : K extends 'sessions'
            ? Record<string, TrackerSession>
            : K extends 'session'
              ? TrackerSession
              : K extends 'queue'
                ? ScrobbleEvent[]
                : K extends 'history'
                  ? ScrobbleEvent[]
                  : K extends `resolve:${string}`
                    ? ResolvedMedia
                    : K extends `alias:${string}`
                      ? ResolvedMedia
                      : // Keys built at runtime (an instance URL, a normalized title) cannot be typed
                        // more precisely than this; the caller narrows what it reads back.
                        unknown;

export async function get<K extends string>(key: K): Promise<StorageValue<K> | undefined> {
  if (usesLedger()) {
    if (key === 'history')
      return (await historySnapshot(await applicationLedger())) as StorageValue<K>;
    if (key === 'queue')
      return (await queueProjection(await applicationLedger())) as StorageValue<K>;
    if (key === 'sessions')
      return (await (await applicationLedger()).sessionSnapshot()) as StorageValue<K>;
    if (key === 'session' || key === 'receipts') return undefined;
  }
  const result = await browser.storage.local.get(key);
  return result[key] as StorageValue<K> | undefined;
}

export async function getMany<K extends readonly string[]>(
  keys: K,
): Promise<{ [P in K[number]]?: StorageValue<P> }> {
  if (
    usesLedger() &&
    keys.some((key) => ['history', 'queue', 'sessions', 'session', 'receipts'].includes(key))
  ) {
    return Object.fromEntries(
      await Promise.all(keys.map(async (key) => [key, await get(key)])),
    ) as { [P in K[number]]?: StorageValue<P> };
  }
  const result = await browser.storage.local.get(keys as unknown as string[]);
  return result as { [P in K[number]]?: StorageValue<P> };
}

/**
 * Subscribe to changes in local storage. Returns the unsubscribe, and the caller must call it
 * when its view unmounts: the options page swaps whole tabs in and out, so a listener left
 * behind keeps re-reading storage for a component that is no longer rendered. The storage area
 * check lives here because every caller wanted the same one.
 */
export function onLocalChange(
  handler: () => void,
  matchesKey?: (key: string) => boolean,
): () => void {
  let lastRevision = 0;
  const receiveRevision = (revision: unknown): boolean => {
    if (
      !affectsLedger(matchesKey) ||
      typeof revision !== 'number' ||
      !Number.isSafeInteger(revision) ||
      revision <= lastRevision
    )
      return false;
    lastRevision = revision;
    return true;
  };
  const listener = (changes: Record<string, unknown>, area: string): void => {
    if (area !== 'local') return;
    if (!matchesKey && Object.keys(changes).length === 0) {
      handler();
      return;
    }
    const hint = changes[LEDGER_REVISION_KEY] as { newValue?: unknown } | undefined;
    const revised = receiveRevision(hint?.newValue);
    if (
      revised ||
      Object.keys(changes).some(
        (key) => key !== LEDGER_REVISION_KEY && (!matchesKey || matchesKey(key)),
      )
    )
      handler();
  };
  browser.storage.onChanged.addListener(listener);
  // Only extension pages subscribe; Node fixtures and content scripts do not open channels.
  const channel =
    typeof location !== 'undefined' &&
    ['chrome-extension:', 'moz-extension:'].includes(location.protocol) &&
    typeof BroadcastChannel !== 'undefined' &&
    affectsLedger(matchesKey)
      ? new BroadcastChannel(LEDGER_CHANNEL)
      : undefined;
  if (channel) {
    channel.onmessage = (event) => {
      if (receiveRevision(event.data?.revision)) handler();
    };
  }
  return () => {
    browser.storage.onChanged.removeListener(listener);
    channel?.close();
  };
}

export async function set<K extends string>(key: K, value: StorageValue<K>): Promise<void> {
  if (usesLedger() && ['history', 'queue', 'sessions', 'session', 'receipts'].includes(key)) {
    throw new Error('Direct ledger writes are forbidden; use atomic commands');
  }
  await browser.storage.local.set({ [key]: value });
}

/**
 * Read-modify-write serialized per key: a second update on the same key queues behind
 * the first instead of racing read-write-read and clobbering its write. Returning null
 * from apply clears the key instead of writing a value. The callback must be synchronous
 * and must not call update recursively or perform side effects. Return a new value for edits.
 * Only cooperating update calls share this lock; direct set and multi-key transactions do not.
 */
export function update<K extends string>(
  key: K,
  apply: (current: StorageValue<K> | undefined) => StorageValue<K> | null,
): Promise<void> {
  if (usesLedger() && key === 'sessions') {
    return applicationLedger().then(async (ledger) => {
      await ledger.changeSessions((current) => {
        const next = apply(current as StorageValue<K>) as Record<string, TrackerSession> | null;
        return next === current ? null : { sessions: next ?? {} };
      });
    });
  }
  if (usesLedger() && ['history', 'queue', 'session', 'receipts'].includes(key)) {
    return Promise.reject(new Error('Direct ledger updates are forbidden; use atomic commands'));
  }
  async function execute(): Promise<void> {
    const current = await get(key);
    const next = apply(current);
    if (next === null) {
      await browser.storage.local.remove(key);
    } else if (next !== current) {
      await set(key, next);
    }
  }

  return withStorageLock(key, execute);
}

/** Serialize related operations under a distinct key. Never reacquire the same lock. */
export function withStorageLock<T>(key: string, execute: () => Promise<T>): Promise<T> {
  // Web Locks serialize cooperating extension contexts; fallback is realm-local only.
  if (typeof navigator !== 'undefined' && typeof navigator.locks?.request === 'function') {
    return navigator.locks.request(`omni:storage:${key}`, execute);
  }

  const prev = chains.get(key) ?? Promise.resolve();
  let cleanup!: () => void;
  const run = prev.then(async () => {
    try {
      return await execute();
    } finally {
      cleanup();
    }
  });
  const chainPromise = run.catch(() => {});
  cleanup = () => {
    if (chains.get(key) === chainPromise) {
      chains.delete(key);
    }
  };
  chains.set(key, chainPromise);
  return run;
}
