import type { Backend, MediaKind } from '../types';
import { trakt } from './trakt';
import { simkl } from './simkl';
import { anilist } from './anilist';
import { mal } from './mal';
import { kitsu } from './kitsu';
import { neodb } from './neodb';
import { createHardcover } from './hardcover';
import { createKOSync } from './kosync';
import { createWebhook } from './webhook';

const hardcover: Backend = createHardcover();
const kosync: Backend = createKOSync();
const webhook: Backend = createWebhook();

export const registry: readonly Backend[] = [
  trakt,
  simkl,
  anilist,
  mal,
  kitsu,
  neodb,
  hardcover,
  kosync,
  webhook,
];

/** Backends that can take this kind, in search-priority order. */
export function backendsFor(kind: MediaKind): readonly Backend[] {
  return registry.filter((backend) => backend.supports.includes(kind));
}

/**
 * Backends currently connected, in registry order. An adapter whose connection probe throws
 * (a stub or a genuinely broken one) counts as not connected rather than failing the scan.
 * The list parameter exists for tests; callers use the default registry.
 */
export async function connectedBackends(
  candidates: readonly Backend[] = registry,
): Promise<Backend[]> {
  const connected: Backend[] = [];
  for (const backend of candidates) {
    try {
      if (await backend.isConnected()) connected.push(backend);
    } catch {
      // Stubs throw by design; a broken adapter is simply not connected.
    }
  }
  return connected;
}
