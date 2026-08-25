import { browser } from 'wxt/browser';
import type { ResolvedMedia, ScrobbleEvent } from '../types';

// ponytail: one promise chain retained per key forever; if distinct keys
// (resolve:/alias:/backends:) reach the thousands, stop retaining finished chains or
// move queue/history to IndexedDB per ARCHITECTURE.md section 9.
const chains = new Map<string, Promise<unknown>>();

/**
 * Value type for each storage key in ARCHITECTURE.md section 9. Only queue, history,
 * resolve and alias have real contracts today (src/types.ts); settings, connectors and
 * backends:<id> tighten to their own shapes when the tickets that own them land.
 */
export type StorageValue<K> = K extends 'settings'
  ? Record<string, unknown>
  : K extends 'connectors'
    ? Record<string, boolean>
    : K extends `backends:${string}`
      ? Record<string, unknown>
      : K extends 'queue'
        ? ScrobbleEvent[]
        : K extends 'history'
          ? ScrobbleEvent[]
          : K extends `resolve:${string}`
            ? ResolvedMedia
            : K extends `alias:${string}`
              ? ResolvedMedia
              : never;

export async function get<K extends string>(key: K): Promise<StorageValue<K> | undefined> {
  const result = await browser.storage.local.get(key);
  return result[key] as StorageValue<K> | undefined;
}

export async function set<K extends string>(key: K, value: StorageValue<K>): Promise<void> {
  await browser.storage.local.set({ [key]: value });
}

/**
 * Read-modify-write serialized per key: a second update on the same key queues behind
 * the first instead of racing read-write-read and clobbering its write.
 */
export function update<K extends string>(
  key: K,
  apply: (current: StorageValue<K> | undefined) => StorageValue<K>,
): Promise<void> {
  const run = (chains.get(key) ?? Promise.resolve()).then(async () => {
    await set(key, apply(await get(key)));
  });
  chains.set(
    key,
    run.catch(() => {}),
  );
  return run;
}
