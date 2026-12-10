import { readRequest } from '../ledger/database';
import { sourceMediaKey } from '../media-identity';
import type { MediaState, ResolvedMedia } from '../../types';
import type {
  Candidate,
  Lookup,
  Pin,
  Resolution,
  Resolver,
  ResolverDependencies,
} from './resolver-contract';

const KEY = 'cs-105:graph';
const TTL = 30 * 24 * 60 * 60 * 1000;
const NAMESPACES = [
  'tmdb',
  'imdb',
  'tvdb',
  'trakt',
  'simkl',
  'anilist',
  'mal',
  'kitsu',
  'mangadex',
  'neodb',
  'hardcover',
] as const;
const KINDS = ['movie', 'show', 'anime', 'manga', 'novel'];

interface Entry {
  candidate: Candidate;
  touchedAt: number;
  cachedAt: number;
}

interface Graph {
  key: string;
  entries: Entry[];
  pins: Pin[];
}

const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function normalize(title: string): string {
  return title
    .normalize('NFKC')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function tokens(value: string): Set<string> {
  return new Set(value.split(' ').filter(Boolean));
}

function trigrams(value: string): Set<string> {
  const chars = Array.from(' ' + value + ' ');
  return new Set(chars.slice(0, -2).map((_, i) => chars.slice(i, i + 3).join('')));
}

function dice(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  return (2 * [...a].filter((part) => b.has(part)).length) / (a.size + b.size);
}

function jaroWinkler(left: string, right: string): number {
  const a = Array.from(left);
  const b = Array.from(right);
  const window = Math.max(0, Math.floor(Math.max(a.length, b.length) / 2) - 1);
  const used = new Set<number>();
  const matches: string[] = [];
  for (let i = 0; i < a.length; i++) {
    for (let j = Math.max(0, i - window); j <= Math.min(b.length - 1, i + window); j++) {
      if (!used.has(j) && a[i] === b[j]) {
        used.add(j);
        matches.push(a[i]!);
        break;
      }
    }
  }
  const count = matches.length;
  if (!count) return 0;
  const aligned = [...used].sort((x, y) => x - y).map((j) => b[j]);
  const swaps = matches.filter((char, i) => char !== aligned[i]).length / 2;
  const jaro = (count / a.length + count / b.length + (count - swaps) / count) / 3;
  let prefix = 0;
  while (prefix < Math.min(4, a.length, b.length) && a[prefix] === b[prefix]) prefix++;
  return jaro > 0.7 ? jaro + prefix * 0.1 * (1 - jaro) : jaro;
}

export function score(left: string, right: string): number {
  const a = normalize(left);
  const b = normalize(right);
  if (!a || !b) return 0;
  if (a === b) return 1;
  return (
    0.15 * dice(tokens(a), tokens(b)) +
    0.2 * dice(trigrams(a), trigrams(b)) +
    0.65 * jaroWinkler(a, b)
  );
}

export function keyOf(lookup: Lookup): string {
  return JSON.stringify([lookup.site, lookup.kind, normalize(lookup.title)]);
}

export function lookupFor(state: MediaState, title = state.rawTitle): Lookup {
  let site = state.connectorId;
  try {
    site = sourceMediaKey(state) ?? new URL(state.url).origin;
  } catch {
    // Historical fixtures can lack a URL.
  }
  return { site, kind: state.kind, title, year: state.year, episode: state.episode };
}

export function identityKey(media: ResolvedMedia): string {
  return JSON.stringify([
    media.kind,
    media.year ?? null,
    NAMESPACES.flatMap((namespace) =>
      media.ids[namespace] === undefined ? [] : [[namespace, String(media.ids[namespace])]],
    ),
  ]);
}

function validText(value: unknown, limit = 4096): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= limit &&
    Array.from(value).every((char) => {
      const code = char.codePointAt(0) ?? 0;
      return (
        code >= 32 &&
        code !== 127 &&
        !(code >= 55296 && code <= 57343) &&
        !(code >= 64976 && code <= 65007) &&
        code % 65536 < 65534
      );
    })
  );
}

function validNumber(value: unknown): boolean {
  return value === undefined || (typeof value === 'number' && Number.isFinite(value) && value >= 0);
}

function validateLookup(value: Lookup): void {
  if (
    !value ||
    !validText(value.site) ||
    !KINDS.includes(value.kind) ||
    !validText(value.title) ||
    !normalize(value.title) ||
    !validNumber(value.year) ||
    !validNumber(value.episode)
  ) {
    throw new Error('Invalid resolver lookup');
  }
}

function validateCandidate(value: Candidate): void {
  if (
    !value ||
    !validText(value.key, 8192) ||
    !value.media ||
    !KINDS.includes(value.media.kind) ||
    !validText(value.media.title) ||
    !normalize(value.media.title) ||
    !validNumber(value.media.year) ||
    !validNumber(value.episode) ||
    !Number.isFinite(value.media.confidence) ||
    value.media.confidence < 0 ||
    value.media.confidence > 1 ||
    !['cache', 'alias', 'search', 'user', 'llm'].includes(value.media.source) ||
    !value.media.ids ||
    typeof value.media.ids !== 'object' ||
    Object.keys(value.media.ids).length === 0 ||
    Object.entries(value.media.ids).some(
      ([key, id]) =>
        !NAMESPACES.some((name) => name === key) ||
        !(validText(id, 256) || (typeof id === 'number' && Number.isSafeInteger(id) && id > 0)),
    ) ||
    (value.media.synonyms !== undefined &&
      (!Array.isArray(value.media.synonyms) ||
        value.media.synonyms.length > 128 ||
        value.media.synonyms.some((title) => !validText(title))))
  ) {
    throw new Error('Invalid resolver candidate');
  }
}

function eligible(lookup: Lookup, candidate: Candidate): boolean {
  return (
    lookup.kind === candidate.media.kind &&
    (lookup.year === undefined ||
      candidate.media.year === undefined ||
      lookup.year === candidate.media.year) &&
    (lookup.episode === undefined ||
      candidate.episode === undefined ||
      lookup.episode === candidate.episode)
  );
}

export function validatePin(pin: Pin): void {
  validateLookup(pin.lookup);
  if (pin.decisionKey !== undefined && !/^alias:.{1,8192}$/.test(pin.decisionKey)) {
    throw new Error('Invalid pin decision key');
  }
  validateCandidate(pin.candidate);
  if (!eligible(pin.lookup, pin.candidate)) throw new Error('Pin identity mismatch');
}

export function createResolver(deps: ResolverDependencies): Resolver {
  const capacity = Math.max(1, Math.min(1000, Math.floor(deps.capacity) || 1));
  function change<T>(fn: (graph: Graph) => T): Promise<T> {
    return deps.database.transact(['meta'], 'readwrite', (tx, finish) => {
      const store = tx.objectStore('meta');
      readRequest(tx, store.get(KEY), (value: Graph | undefined) => {
        const graph = value ?? { key: KEY, entries: [], pins: [] };
        const now = deps.now();
        graph.entries = graph.entries.filter(
          (row) => now >= row.cachedAt && now - row.cachedAt < TTL,
        );
        const result = fn(graph);
        graph.entries.sort(
          (a, b) => b.touchedAt - a.touchedAt || order(a.candidate.key, b.candidate.key),
        );
        graph.entries = graph.entries.slice(0, capacity);
        store.put(graph);
        finish(result);
      });
    });
  }

  async function remember(candidate: Candidate): Promise<void> {
    validateCandidate(candidate);
    await change((graph) => {
      graph.entries = graph.entries.filter((row) => row.candidate.key !== candidate.key);
      graph.entries.push({ candidate, touchedAt: deps.now(), cachedAt: deps.now() });
    });
  }

  function local(lookup: Lookup): Promise<Resolution> {
    return change((graph) => {
      const pin = graph.pins.find((row) => keyOf(row.lookup) === keyOf(lookup));
      if (pin && eligible(lookup, pin.candidate)) {
        return { status: 'hit', media: pin.candidate.media, source: 'pin' };
      }
      const ranked = graph.entries
        .filter((row) => eligible(lookup, row.candidate))
        .map((row) => ({
          row,
          score: Math.max(
            ...[row.candidate.media.title, ...(row.candidate.media.synonyms ?? [])].map((title) =>
              score(lookup.title, title),
            ),
          ),
        }))
        .sort((a, b) => b.score - a.score || order(a.row.candidate.key, b.row.candidate.key));
      const first = ranked[0];
      if (!first || first.score < 0.9) return { status: 'miss' };
      const second = ranked[1];
      if (second && first.score - second.score < 0.08) return { status: 'ambiguous' };
      first.row.touchedAt = deps.now();
      return { status: 'hit', media: first.row.candidate.media, source: 'cache' };
    });
  }

  return {
    remember,
    byId(namespace, id) {
      return change((graph) =>
        graph.entries
          .filter(
            (row) =>
              row.candidate.media.ids[namespace] !== undefined &&
              String(row.candidate.media.ids[namespace]) === String(id),
          )
          .map((row) => row.candidate),
      );
    },
    localCandidates(lookup) {
      validateLookup(lookup);
      return change((graph) =>
        graph.entries
          .filter((row) => eligible(lookup, row.candidate))
          .map((row) => ({
            candidate: row.candidate,
            score: Math.max(
              ...[row.candidate.media.title, ...(row.candidate.media.synonyms ?? [])].map((title) =>
                score(lookup.title, title),
              ),
            ),
          }))
          .filter((row) => row.score >= 0.82)
          .sort((a, b) => b.score - a.score || order(a.candidate.key, b.candidate.key))
          .slice(0, 20)
          .map((row) => row.candidate),
      );
    },
    async resolve(lookup) {
      validateLookup(lookup);
      let result = await local(lookup);
      if (result.status === 'miss') {
        for (const row of await deps.search(lookup)) await remember(row);
        result = await local(lookup);
      }
      if (result.status === 'ambiguous') deps.diagnostic('ambiguous');
      return result;
    },
    async pin(pin) {
      validatePin(pin);
      await change((graph) => {
        graph.pins = graph.pins.filter((row) => keyOf(row.lookup) !== keyOf(pin.lookup));
        if (graph.pins.length >= 10_000) throw new Error('Pin capacity exceeded');
        graph.pins.push(pin);
      });
    },
    async unpin(lookup) {
      validateLookup(lookup);
      await change((graph) => {
        graph.pins = graph.pins.filter((row) => keyOf(row.lookup) !== keyOf(lookup));
      });
    },
    async clearMatches() {
      await change((graph) => {
        graph.pins = [];
        graph.entries = [];
      });
    },
    exportPins() {
      return change((graph) =>
        graph.pins.slice().sort((a, b) => order(keyOf(a.lookup), keyOf(b.lookup))),
      );
    },
    async importPins(pins, missingOnly = false) {
      if (pins.length > 10_000) throw new Error('Pin capacity exceeded');
      for (const pin of pins) validatePin(pin);
      await change((graph) => {
        const merged = new Map(graph.pins.map((pin) => [keyOf(pin.lookup), pin]));
        for (const pin of pins) {
          const key = keyOf(pin.lookup);
          if (!missingOnly || !merged.has(key)) merged.set(key, pin);
        }
        if (merged.size > 10_000) throw new Error('Pin capacity exceeded');
        graph.pins = [...merged.values()];
      });
    },
  };
}
