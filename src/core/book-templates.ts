/**
 * Book metadata templates (CS-054). A book site is a domain, not a CMS theme, so the template
 * list is data rather than code: adding a site is adding an entry here, and a community list can
 * carry the long tail without a new build.
 *
 * Everything in this module is pure: it takes strings a connector read off the page and returns
 * metadata, so it can be tested without a browser. The connector owns the DOM reading, exactly as
 * `generic-reading.ts` splits `readReadingState` from `read()`.
 */

/** A book site the template applies to. */
export interface BookTemplateConfig {
  id: string;
  /** Browser match patterns this template claims. The connector matches these, then reads. */
  matches: string[];
}

/**
 * Known book sites. Covers the catalogue sites people actually browse and the few reader-shaped
 * ones (Open Library's read pages), including ISBN-bearing pages.
 *
 * `// ponytail: static list; a signed community list can extend this without a new build (CS-045).`
 */
export const BOOK_TEMPLATES: readonly BookTemplateConfig[] = [
  { id: 'goodreads', matches: ['*://*.goodreads.com/*'] },
  { id: 'thestorygraph', matches: ['*://*.thestorygraph.com/*'] },
  { id: 'bookbub', matches: ['*://*.bookbub.com/*'] },
  { id: 'openlibrary', matches: ['*://*.openlibrary.org/*'] },
  { id: 'hardcover', matches: ['*://*.hardcover.app/*'] },
  { id: 'librarything', matches: ['*://*.librarything.com/*'] },
];

/** The metadata a book page exposes, in the shape the connector needs to build a `MediaState`. */
export interface BookMetadata {
  title: string;
  author?: string;
  isbn?: string;
  year?: number;
}

/** Everything a caller read off the page, so the parsing stays free of DOM types. */
export interface BookDocumentInput {
  /** The text of every `<script type="application/ld+json">` block on the page. */
  jsonLd?: readonly string[];
  /** `meta[property="og:type"]`. */
  ogType?: string | null;
  /** `meta[property="og:title"]`. */
  ogTitle?: string | null;
  /** `meta[name="author"]`, `meta[property="books:author"]` or `meta[property="og:book:author"]`. */
  author?: string | null;
  /** `document.title`, the last resort before giving up. */
  title?: string | null;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)
    : undefined;
}

/** `@type` is a string in most pages and an array in plenty of others; both are legal. */
function hasType(node: Record<string, unknown>, wanted: string): boolean {
  const type = node['@type'];
  if (typeof type === 'string') return type.toLowerCase() === wanted;
  if (Array.isArray(type)) {
    return type.some((entry) => typeof entry === 'string' && entry.toLowerCase() === wanted);
  }
  return false;
}

/** Flatten an array, a `@graph`, or a single node into the list of JSON-LD nodes to inspect. */
function nodes(value: unknown): Record<string, unknown>[] {
  if (Array.isArray(value)) return value.flatMap(nodes);
  const node = asRecord(value);
  if (!node) return [];
  const graph = node['@graph'];
  return graph === undefined ? [node] : [...nodes(graph), node];
}

function text(value: unknown): string | undefined {
  if (typeof value === 'string' && value.trim() !== '') return value.trim();
  const record = asRecord(value);
  if (record && typeof record.name === 'string' && record.name.trim() !== '') {
    return record.name.trim();
  }
  return undefined;
}

/**
 * The first schema.org `Book` node in the given JSON-LD blocks, or null when the page declares no
 * book. Unparseable blocks are skipped rather than thrown: a page with one broken script tag still
 * has a usable one.
 */
export function parseBookJsonLd(blocks: readonly string[]): BookMetadata | null {
  for (const block of blocks) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(block);
    } catch {
      continue;
    }
    for (const node of nodes(parsed)) {
      if (!hasType(node, 'book')) continue;
      const title = text(node.name) ?? text(node.headline);
      if (!title) continue;
      const isbn = text(node.isbn);
      const published = text(node.datePublished) ?? text(node.dateModified);
      const year = published ? Number(published.slice(0, 4)) : Number.NaN;
      return {
        title,
        ...(text(node.author) ? { author: text(node.author) } : {}),
        ...(isbn ? { isbn } : {}),
        ...(Number.isFinite(year) ? { year } : {}),
      };
    }
  }
  return null;
}

/**
 * True when the page declares itself a book; a schema.org `Book` node or `og:type` of `book`
 * (`books.book` is what Goodreads and friends emit). This is the template's own signal, the job
 * the theme globals do for Madara and DooPlay (CS-061), and the reason the connector can ship no
 * match patterns and still be selectable.
 */
export function isBookDocument(input: BookDocumentInput): boolean {
  const ogType = input.ogType?.trim().toLowerCase();
  if (ogType === 'book' || ogType?.startsWith('books.')) return true;
  return parseBookJsonLd(input.jsonLd ?? []) !== null;
}

/**
 * Book metadata in source priority order: JSON-LD `Book`, then Open Graph, then the plain author
 * and title meta tags. Returns null when the page carries no book signal at all, so a caller can
 * use it both as the probe and as the parse.
 */
export function readBookMetadata(input: BookDocumentInput): BookMetadata | null {
  if (!isBookDocument(input)) return null;

  const fromJsonLd = parseBookJsonLd(input.jsonLd ?? []);
  const title = fromJsonLd?.title ?? input.ogTitle?.trim() ?? input.title?.trim();
  if (!title) return null;

  const author = fromJsonLd?.author ?? input.author?.trim() ?? undefined;
  return {
    title,
    ...(author ? { author } : {}),
    ...(fromJsonLd?.isbn ? { isbn: fromJsonLd.isbn } : {}),
    ...(fromJsonLd?.year ? { year: fromJsonLd.year } : {}),
  };
}

/** A catalog identity alone is never evidence of consumption. */
export function hasBookReader(doc: {
  querySelector(selector: string): { textContent?: string | null } | null;
}): boolean {
  const reader = doc.querySelector(
    '#chapter-content, .chapter-content, #chapter[data-chapter], [data-reader-content]',
  );
  return !!reader?.textContent?.trim();
}
