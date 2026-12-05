import type { MediaKind } from '../../types';
import type { ExtractInput, Extraction, Provenance, Reason, Tier } from './cascade-contract';

interface ElementLike {
  textContent?: string | null;
  getAttribute(name: string): string | null;
}

interface DocumentLike {
  querySelector(selector: string): ElementLike | null;
  querySelectorAll(selector: string): ArrayLike<{ textContent?: string | null }>;
}

const TYPES: Readonly<Record<string, MediaKind>> = {
  Movie: 'movie',
  TVEpisode: 'show',
  TVSeries: 'show',
  Book: 'novel',
  ComicStory: 'manga',
  'video.movie': 'movie',
  'video.episode': 'show',
  'video.tv_show': 'show',
  'books.book': 'novel',
  movie: 'movie',
  show: 'show',
  anime: 'anime',
  manga: 'manga',
  novel: 'novel',
};

function kind(value: unknown): MediaKind | undefined {
  return typeof value === 'string' && Object.hasOwn(TYPES, value) ? TYPES[value] : undefined;
}

function title(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const result = value.replace(/\s+/gu, ' ').trim();
  if (
    !result ||
    result.length > 4096 ||
    /^(?:login|sign in|home|search|loading|untitled|error|access denied)$/iu.test(result)
  ) {
    return undefined;
  }
  if (
    Array.from(result).some((char) => {
      const n = char.codePointAt(0) ?? 0;
      return (
        n < 32 ||
        n === 127 ||
        (n >= 55296 && n <= 57343) ||
        (n >= 64976 && n <= 65007) ||
        n % 65536 >= 65534
      );
    })
  )
    return undefined;
  return result;
}

function typed(value: unknown, type: unknown, tierUsed: Tier): Extraction | undefined {
  const name = title(value);
  const mediaKind = kind(type);
  return name && mediaKind ? { title: name, kind: mediaKind, tierUsed } : undefined;
}

function ld(node: unknown, budget: { remaining: number }, depth = 0): Extraction[] {
  if (depth > 12 || budget.remaining-- <= 0 || !node || typeof node !== 'object') return [];
  if (Array.isArray(node))
    return node.slice(0, 128).flatMap((child) => ld(child, budget, depth + 1));
  const row = node as Record<string, unknown>;
  const types = Array.isArray(row['@type']) ? row['@type'] : [row['@type']];
  const found = types
    .map((type) => typed(row.name, type, 1))
    .filter((result): result is Extraction => result !== undefined);
  return [...found, ...ld(row['@graph'], budget, depth + 1)];
}

function unique(rows: readonly Extraction[]): Extraction | null | undefined {
  const first = rows[0];
  if (!first) return undefined;
  if (rows.some((row) => row.title !== first.title || row.kind !== first.kind)) return null;
  return first;
}

function pathKind(raw: string): MediaKind | undefined {
  try {
    const url = new URL(raw);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
      return undefined;
    const parts = url.pathname.toLowerCase().split('/').filter(Boolean);
    if (parts.some((part) => ['login', 'signin', 'search', 'catalog', 'account'].includes(part))) {
      return undefined;
    }
    if (parts.length < 2) return undefined;
    if (parts[0] === 'watch') return parts[1] === 'episode' ? 'show' : 'movie';
    if (parts[0] === 'movie' || parts[0] === 'movies') return 'movie';
    if (parts[0] === 'episode' || parts[0] === 'tv') return 'show';
    if (parts[0] === 'manga' || parts[0] === 'chapter') return 'manga';
    if (parts[0] === 'novel' || parts[0] === 'book') return 'novel';
    return undefined;
  } catch {
    return undefined;
  }
}

export function extractDocument(
  doc: DocumentLike,
  input: Omit<ExtractInput, 'html'>,
  diagnostic: (value: Provenance) => void,
  legacy?: Extraction,
): Extraction | null {
  const finish = (row: Extraction | null, fallbackReason: Reason) => {
    diagnostic({ tierUsed: row?.tierUsed ?? null, fallbackReason });
    return row;
  };
  try {
    const url = new URL(input.url);
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      url.username ||
      url.password ||
      /(?:^|\/)(?:login|signin|search|catalog|account)(?:\/|$)/i.test(url.pathname)
    )
      return finish(null, 'insufficient');
  } catch {
    if (input.url) return finish(null, 'insufficient');
  }
  const safeLegacy = legacy && typed(legacy.title, legacy.kind, legacy.tierUsed);
  const media = typed(input.mediaSession?.title, input.mediaSession?.kind, 1);
  if (media) return finish(media, 'none');
  const rows: Extraction[] = [];
  const budget = { remaining: 512 };
  for (const script of Array.from(doc.querySelectorAll('script[type="application/ld+json"]')).slice(
    0,
    64,
  )) {
    const raw = script.textContent ?? '';
    if (raw.length > 131_072) continue;
    try {
      rows.push(...ld(JSON.parse(raw), budget));
    } catch {
      // Malformed metadata does not execute or block lower tiers.
    }
  }
  const structured = unique(rows);
  if (structured === null) return finish(null, 'insufficient');
  if (structured) return finish(structured, 'none');
  const meta = (property: string) =>
    doc.querySelector('meta[property="' + property + '"]')?.getAttribute('content');
  const og = typed(meta('og:title'), meta('og:type'), 1);
  if (og) return finish(og, 'none');
  if (safeLegacy?.tierUsed === 1) return finish(safeLegacy, 'none');

  if (Number.isSafeInteger(input.selectorVersion) && input.selectorVersion > 0) {
    for (const selector of input.selectors.slice(0, 32)) {
      try {
        const el = doc.querySelector(selector);
        const result = typed(el?.textContent, el?.getAttribute('data-kind'), 2);
        if (result) return finish(result, 'structured-missing');
      } catch {
        // A broken selector does not invalidate the rest of the versioned list.
      }
    }
  }
  if (safeLegacy?.tierUsed === 2) return finish(safeLegacy, 'structured-missing');
  const fallback = typed(input.documentTitle, pathKind(input.url), 3) ?? safeLegacy;
  return finish(fallback ?? null, fallback ? 'selector-missing' : 'insufficient');
}

export function extract(
  input: ExtractInput,
  diagnostic: (value: Provenance) => void,
): Extraction | null {
  if (input.html.length > 2_000_000) {
    diagnostic({ tierUsed: null, fallbackReason: 'insufficient' });
    return null;
  }
  const doc = new DOMParser().parseFromString(input.html, 'text/html');
  return extractDocument(doc, input, diagnostic);
}
