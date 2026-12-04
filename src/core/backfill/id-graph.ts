import type { MediaKind } from '../../types';
import type {
  CanonicalIdentifier,
  IdentifierNamespace,
  IdentityEvidence,
  MediaIdGraph,
  MediaIdentifier,
} from './backfill-contract';

export const IDENTIFIER_NAMESPACES: readonly IdentifierNamespace[] = Object.freeze([
  'tmdb',
  'imdb',
  'tvdb',
  'mal',
  'anilist',
  'kitsu',
  'isbn',
  'neodb',
  'hardcover',
  'trakt',
  'simkl',
]);

const KINDS: readonly MediaKind[] = ['movie', 'show', 'anime', 'manga', 'novel'];

function isbn(value: string): string | undefined {
  if (!/^[0-9Xx -]+$/.test(value)) return undefined;
  const compact = value.replace(/[ -]/g, '').toUpperCase();
  if (/^\d{9}[\dX]$/.test(compact)) {
    const sum = [...compact].reduce(
      (total, digit, index) => total + (digit === 'X' ? 10 : Number(digit)) * (10 - index),
      0,
    );
    return sum % 11 === 0 ? compact : undefined;
  }
  if (!/^(978|979)\d{10}$/.test(compact)) return undefined;
  const sum = [...compact].reduce(
    (total, digit, index) => total + Number(digit) * (index % 2 === 0 ? 1 : 3),
    0,
  );
  return sum % 10 === 0 ? compact : undefined;
}

/** Scope is a nonsecret instance base, not an endpoint credential. */
export function instanceScope(raw: string): string | undefined {
  try {
    const url = new URL(raw);
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      return undefined;
    return url.href.replace(/\/+$/, '');
  } catch {
    return undefined;
  }
}

export function normalizeIdentifier(input: MediaIdentifier): CanonicalIdentifier | undefined {
  if (!IDENTIFIER_NAMESPACES.includes(input.namespace)) return undefined;
  const { namespace, value } = input;
  if (typeof value !== 'string' && typeof value !== 'number') return undefined;
  if (namespace === 'neodb') {
    if (typeof value !== 'string' || !/^[A-Za-z0-9]{22}$/.test(value) || !input.scope)
      return undefined;
    const scope = instanceScope(input.scope);
    return scope ? Object.freeze({ namespace, value, scope }) : undefined;
  }
  if (input.scope !== undefined) return undefined;
  if (namespace === 'imdb') {
    if (typeof value !== 'string' || !/^tt\d{7,}$/.test(value) || /^tt0+$/.test(value))
      return undefined;
    return Object.freeze({ namespace, value });
  }
  if (namespace === 'isbn') {
    if (typeof value !== 'string') return undefined;
    const canonical = isbn(value);
    return canonical ? Object.freeze({ namespace, value: canonical }) : undefined;
  }
  const canonical = String(value);
  if (!/^[1-9]\d*$/.test(canonical) || !Number.isSafeInteger(Number(canonical))) return undefined;
  return Object.freeze({ namespace, value: canonical });
}

function key(kind: MediaKind, id: CanonicalIdentifier): string {
  return JSON.stringify([kind, id.namespace, id.scope ?? '', id.value]);
}

function slot(id: CanonicalIdentifier): string {
  return JSON.stringify([id.namespace, id.scope ?? '']);
}

/** Immutable graph. Traverse only explicit identity edges; retain contradictory evidence. */
export function createMediaIdGraph(evidence: readonly IdentityEvidence[]): MediaIdGraph {
  const nodes = new Map<string, CanonicalIdentifier>();
  const edges = new Map<string, Set<string>>();
  for (const record of evidence) {
    if (
      !KINDS.includes(record.kind) ||
      !['user-confirmed', 'verified-provider'].includes(record.provenance) ||
      !record.identifiers.length
    )
      throw new Error('Invalid identity evidence');
    const keys: string[] = [];
    for (const raw of record.identifiers) {
      const id = normalizeIdentifier(raw);
      if (!id) throw new Error('Invalid identity evidence identifier');
      const node = key(record.kind, id);
      nodes.set(node, id);
      if (!edges.has(node)) edges.set(node, new Set());
      keys.push(node);
    }
    // A star connects the entire evidence record without quadratic edge storage.
    const root = keys[0];
    if (!root) throw new Error('Empty identity evidence');
    for (const member of keys.slice(1)) {
      edges.get(root)?.add(member);
      edges.get(member)?.add(root);
    }
  }

  return Object.freeze<MediaIdGraph>({
    lookup(kind, observed, required) {
      if (!KINDS.includes(kind) || !observed.length) return { status: 'missing' };
      const selected = new Map<string, CanonicalIdentifier>();
      const queue: string[] = [];
      const visited = new Set<string>();

      function collect(id: CanonicalIdentifier): boolean {
        const previous = selected.get(slot(id));
        if (previous && previous.value !== id.value) return false;
        selected.set(slot(id), id);
        return true;
      }

      for (const raw of observed) {
        const id = normalizeIdentifier(raw);
        if (!id) return { status: 'missing' };
        if (!collect(id)) return { status: 'ambiguous' };
        queue.push(key(kind, id));
      }

      for (let index = 0; index < queue.length; index++) {
        const node = queue[index];
        if (node === undefined || visited.has(node)) continue;
        visited.add(node);
        const id = nodes.get(node);
        if (id && !collect(id)) return { status: 'ambiguous' };
        for (const neighbor of edges.get(node) ?? []) {
          if (!visited.has(neighbor)) queue.push(neighbor);
        }
      }

      const identifiers = Object.freeze([...selected.values()]);
      if (required.some((namespace) => !identifiers.some((id) => id.namespace === namespace)))
        return { status: 'missing' };
      return Object.freeze({ status: 'resolved', identifiers });
    },
  });
}
