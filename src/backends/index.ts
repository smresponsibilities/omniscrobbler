import type { Backend, MediaKind } from '../types';
import { createSimkl } from './simkl';

/**
 * A backend module is `throw new Error('not implemented')` until its own ticket lands;
 * the registry shape and order are the contract everything else builds on. The order is
 * also the search-priority order of ARCHITECTURE.md section 7 step 4 — do not reorder.
 */
function notImplemented(what: string): never {
  throw new Error(`not implemented: ${what}`);
}

function stub(id: string, supports: MediaKind[]): Backend {
  return {
    id,
    supports,
    isConnected: () => Promise.reject(new Error('not implemented')),
    connect: () => Promise.reject(new Error('not implemented')),
    disconnect: () => Promise.reject(new Error('not implemented')),
    search: () => notImplemented('search'),
    scrobble: () => notImplemented('scrobble'),
  };
}

const trakt: Backend = stub('trakt', ['movie', 'show']);
const simkl: Backend = createSimkl({});
const anilist: Backend = stub('anilist', ['anime', 'manga']);
const mal: Backend = stub('mal', ['anime', 'manga']);
const kitsu: Backend = stub('kitsu', ['anime', 'manga']);
const neodb: Backend = stub('neodb', ['movie', 'show', 'anime', 'manga', 'novel']);
const webhook: Backend = stub('webhook', ['movie', 'show', 'anime', 'manga', 'novel']);

export const registry: readonly Backend[] = [trakt, simkl, anilist, mal, kitsu, neodb, webhook];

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
