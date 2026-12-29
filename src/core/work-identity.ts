import type { MediaKind } from '../types';
import type { LibraryWorkLink } from './journal';

const KINDS: readonly MediaKind[] = ['movie', 'show', 'anime', 'manga', 'novel'];

export interface ProviderLibraryKey {
  kind: MediaKind;
  ids: Record<string, string>;
}

function validId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 160;
}

/** Parse only provider-ID identity keys; source and occurrence keys stay source-specific. */
export function parseProviderLibraryKey(key: string): ProviderLibraryKey | undefined {
  let value: unknown;
  try {
    value = JSON.parse(key);
  } catch {
    return undefined;
  }
  if (!Array.isArray(value) || value.length !== 3 || value[0] !== 'provider') return undefined;
  const kind = value[1];
  if (!KINDS.includes(kind as MediaKind)) return undefined;
  const pairs = value[2];
  if (!Array.isArray(pairs) || !pairs.length || pairs.length > 32) return undefined;
  const entries: [string, string][] = [];
  const seen = new Set<string>();
  for (const pair of pairs) {
    if (!Array.isArray(pair) || pair.length !== 2) return undefined;
    const [name, id] = pair;
    if (typeof name !== 'string' || !/^[a-z][a-z0-9-]{0,31}$/.test(name)) return undefined;
    if (!validId(id) || seen.has(name)) return undefined;
    seen.add(name);
    entries.push([name, id]);
  }
  entries.sort(([left], [right]) => left.localeCompare(right));
  return { kind: kind as MediaKind, ids: Object.fromEntries(entries) };
}

function sharedIdsMatch(left: Record<string, string>, right: Record<string, string>): boolean {
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  const shared = leftKeys.filter((key) => key in right);
  if (!shared.length) return false;
  if (!shared.every((key) => left[key] === right[key])) return false;
  // Only a pure addition or removal of provider IDs keeps the same stable work identity.
  return shared.length === leftKeys.length || shared.length === rightKeys.length;
}

/**
 * Resolve a changing provider-ID set to one manually linked work. Exact keys win.
 * Conflicting IDs, unrelated kinds, disjoint sets and multiple works stay unresolved.
 */
export function canonicalLibraryLink(
  links: readonly LibraryWorkLink[],
  key: string,
): LibraryWorkLink | undefined {
  const exact = links.find((link) => link.key === key);
  if (exact) return exact;
  const query = parseProviderLibraryKey(key);
  if (!query) return undefined;
  const matches: LibraryWorkLink[] = [];
  for (const link of links) {
    if (link.kind !== query.kind) continue;
    const parsed = parseProviderLibraryKey(link.key);
    if (!parsed || parsed.kind !== query.kind) continue;
    if (sharedIdsMatch(query.ids, parsed.ids)) matches.push(link);
  }
  if (!matches.length) return undefined;
  const workIds = new Set(matches.map((link) => link.workId));
  if (workIds.size !== 1) return undefined;
  return matches[0];
}
