# Connector Authoring Guide

**Current repair specification:** [Consolidated Parts 1–4 audit](research/CONSOLIDATED_EXTENSION_AUDIT.md)
contains DEF-001 through DEF-028, dependencies and release gates. CS-092 is merged; all
follow-up IDs remain open. Treat earlier descriptions as historical where they conflict.

A connector is the only site-specific code in the project. This guide is the whole job: what to
write, how to test it, and the two places a new connector has to be added before it ever runs.

Read [ARCHITECTURE.md](ARCHITECTURE.md) section 4 first. It explains why connectors exist at all,
and why injection is permission-gated per origin instead of declared in the manifest.

---

## 1. The four kinds of connector

1. **Generic video connector** (`src/connectors/generic-video.ts`) — the default for anything with
   an HTML5 player. Picks the largest visible `<video>` on the page, reads `currentTime`,
   `duration` and `paused`, and takes the title from JSON-LD (`Movie`, `TVEpisode`,
   `VideoObject`), then Open Graph `og:title`, then `document.title`.
2. **Generic reading connector** (`src/connectors/generic-reading.ts`) — the default for reader
   pages. Takes the title from Open Graph or the `<h1>`, and the chapter number from an ordered
   list of regexes applied to the URL first and the title second.
3. **Site connectors** — a module that overrides only the fields the generic connectors get wrong
   for one site. Most are a handful of lines over one of the two generic reads. Write one when a
   site is popular enough that its default title is unusable.

Site connectors never bring their own permission model. The user grants an origin, and the single
content-script bundle is injected there; `matches` only decides which connector claims the page
once the script is already running on it.

4. **Template connectors** — a site *shape* rather than a site: `book-template` covers any page
   that declares itself a book in its metadata (Goodreads, The StoryGraph, BookBub, Open Library,
   Hardcover, LibraryThing), the way `madara` covers any page running the Madara theme. The domain
   list lives in `src/core/book-templates.ts` as data, so extending it is an entry, not a
   connector. A template connector ships `matches: []` and is selected by a probe, which is
   section 3's registration step 3.

---

## 2. The contract

`Connector` and `MediaState` live in `src/types.ts` and are the contract between layers. Changing
either is a ticket of its own, never a side effect of adding a connector.

```ts
export interface Connector {
  id: string; // unique, lowercase, matches the file name: 'asurascans', 'royal-road'
  kind: MediaKind; // 'movie' | 'show' | 'anime' | 'manga' | 'novel'
  matches: string[]; // browser match patterns this connector claims
  read(): MediaState | null; // called every 10 s by the content-script host
}

export interface MediaState {
  connectorId: string;
  kind: MediaKind;
  url: string;
  rawTitle: string; // exactly what the page said; never cleaned here
  season?: number;
  episode?: number;
  chapter?: number; // reading: may be fractional, e.g. 12.5
  volume?: number;
  year?: number;
  position?: number; // video: seconds. reading: undefined
  duration?: number;
  progress: number; // 0..1
  paused: boolean;
  capturedAt: number; // Date.now()
}
```

`read()` takes **no arguments** and returns `null` when it cannot tell what is playing. It must be
**synchronous**: the heartbeat host calls it without awaiting and forwards a non-null result
straight into the tracker, so an `async read()` sends a `Promise` where a `MediaState` belongs and
the page silently stops scrobbling.

### Rules that are not negotiable

1. **Title sources, in order:** JSON-LD, Open Graph meta tags, `aria-label`, `data-*` attributes,
   visible text. Never a generated class name, and never a positional selector such as
   `div > div:nth-child(3)`.
2. **Return `null` rather than a guess.** A missing scrobble is recoverable; a wrong one pollutes
   the user's history with an entry they cannot correct. `dynamic.ts` is the worked example: it
   reports the page's own metadata or nothing at all.
3. **`read()` only reads the page.** No network calls, no storage writes, no title cleanup, no
   resolution. Cleaning happens later, in the resolver.
4. **Keep the parsing out of `read()`.** Export a pure function that takes a document, a URL and a
   timestamp. `read()` becomes a thin adapter over it, and the parsing becomes testable without a
   browser. `readVideoState` and `readReadingState` in the two generic connectors are the pattern.
5. **Aim for under 40 lines.** A connector that needs more is usually a second generic read that
   belongs in `generic-video.ts` or `generic-reading.ts` instead.

---

## 3. Registration, the step that is easy to miss

A connector module that nothing imports is dead code. It compiles, its tests pass, and it never
runs on a single page. Two places have to know about it:

1. **The registry**, in `src/connectors/index.ts`. Import the connector and append it to the
   `connectors` array:

   ```ts
   export const connectors: Connector[] = [
     mangadex,
     webtoons,
     // ...
     mySite, // <- your connector
   ];
   ```

   Array order **is** the claim order: `pickConnector` walks the array and the first connector
   whose `matches` fits `location.href` wins. Two connectors claiming the same origin conflict
   silently, and the earlier one always wins.

2. **A theme probe**, if the connector targets a CMS template rather than a domain. Some sites
   change domain faster than a pattern list can follow, so those connectors ship `matches: []`
   and are identified by the theme's own global object instead. Madara, DooPlay and PsyPlay work
   this way:

   ```ts
   // In the connector module, next to the connector itself.
   export function isDooPlayTheme(globals: Record<string, unknown>): boolean {
     return globals.doo_media !== undefined || globals.doo_player !== undefined;
   }

   export const dooplay: Connector = {
     id: 'dooplay',
     kind: 'movie',
     matches: [],
     read() {
       // Decline the page when the theme is not there. Without this the connector's generic
       // fallback would claim pages the generic connectors are supposed to handle.
       if (!isDooPlayTheme(window as unknown as Record<string, unknown>)) return null;
       // ...
     },
   };
   ```

   Then add it to `THEME_TEMPLATES` in `src/connectors/index.ts`. `pickConnector` probes those
   after pattern matching and before the generic fallbacks, and it takes the page's globals as a
   fourth argument so the probe is testable without a browser. Two rules keep this honest:

   - **Detect on something the theme owns.** The global `read()` already parses is the safest
     marker there is. Do not invent a selector from a theme's naming conventions.
   - **Use the same predicate in `read()`.** Detection in the probe and a second, different check
     inside `read()` is how a connector starts claiming pages it cannot read.

   `mangastream` is deliberately absent from that list: it is the generic reading read with a
   different id, so its pages already resolve through `generic-reading` without it.

3. **A document probe**, when the site is a *shape* rather than a theme and ships no match
   patterns either. `book-template` is the worked example: a book page announces itself in its
   metadata — a schema.org `Book` node in `<script type="application/ld+json">`, or
   `og:type=books.book` — which the page's globals cannot show. The probe takes the document, not
   the globals, and runs in the same window as the theme probes:

   ```ts
   const DOCUMENT_TEMPLATES: ReadonlyArray<{
     connector: Connector;
     detects: (doc: DocumentLike) => boolean;
   }> = [{ connector: bookTemplate, detects: isBookPage }];
   ```

   Both probe kinds follow the same two rules, and the connector's `read()` repeats its own
   predicate before reading, so the generic fallbacks keep the pages the template does not own.
   A template connector that ships `matches: []` and is in neither probe list is a module that
   compiles, tests green, and never runs.

`dynamic` stays **last** in the registry. It claims several hundred domains and only fills the gap
that a more accurate site connector for the same origin has already declined to take.

---

## 4. A complete connector, start to finish

A manga reader whose heading is a mess, so the title has to come from Open Graph instead.

`src/connectors/my-site.ts`:

```ts
import type { Connector, MediaState } from '../types';
import { readReadingState, type DocumentLike } from './generic-reading';

/**
 * Pure read, exported for tests: given a page, decide what is being read. Returns null
 * rather than a guess, so a broken page produces no scrobble instead of a wrong one.
 */
export function readMySite(doc: DocumentLike, url: string, now: number): MediaState | null {
  const state = readReadingState(doc, url, now, 0);
  if (!state) return null;
  // Override only what the generic reading connector gets wrong on this site.
  return { ...state, connectorId: 'my-site', kind: 'manga' };
}

export const mySite: Connector = {
  id: 'my-site',
  kind: 'manga',
  matches: ['*://*.example.com/*'],
  read() {
    return readMySite(document as unknown as DocumentLike, location.href, Date.now());
  },
};
```

`src/connectors/my-site.test.ts`, next to the connector it covers:

```ts
import { describe, expect, it } from 'vitest';
import { readMySite } from './my-site';
import type { DocumentLike } from './generic-reading';

function doc(overrides: Partial<DocumentLike> = {}): DocumentLike {
  return {
    title: 'Fallback title',
    querySelector: () => null,
    querySelectorAll: () => [],
    ...overrides,
  };
}

describe('readMySite', () => {
  it('reports the Open Graph title as a manga with its chapter', () => {
    const withOgTitle = doc({
      querySelector: (selector: string) =>
        selector === 'meta[property="og:title"]' ? { getAttribute: () => 'My Series' } : null,
    });

    const state = readMySite(withOgTitle, 'https://example.com/my-series/chapter-12', 1000);

    expect(state).toMatchObject({
      connectorId: 'my-site',
      kind: 'manga',
      rawTitle: 'My Series',
      chapter: 12,
      capturedAt: 1000,
    });
  });

  it('returns null when the page has no title to report', () => {
    expect(readMySite(doc({ title: '' }), 'https://example.com/x', 0)).toBeNull();
  });
});
```

Two rules for the test file, both visible in the existing suites:

- **Cover the branches, not just the happy path.** A missing meta tag, a fractional chapter, the
  page shape that makes the connector give up: each one is a test. `index.test.ts` is the model.
- **Feed it a stub document, or a real one through `linkedom`.** `linkedom` is already a
  devDependency, for the cases where hand-building a `DocumentLike` becomes sillier than parsing
  a short HTML string. No test may hit the network or depend on a live site.

---

## 5. Checklist before opening the pull request

- [ ] `id` is lowercase and matches the file name.
- [ ] `matches` patterns are the narrowest ones that cover the site, and no two registered
      connectors claim the same origin.
- [ ] The connector is imported and registered in `src/connectors/index.ts` — in `connectors`
      (it has patterns), in `THEME_TEMPLATES` (it has a theme-global probe), or in
      `DOCUMENT_TEMPLATES` (it has a document-metadata probe).
- [ ] The parsing lives in an exported pure function, and `read()` is a thin adapter over it.
- [ ] Selectors follow the priority order in section 2, and nothing depends on generated class
      names.
- [ ] Every branch that returns `null` has a test asserting it.
- [ ] `pnpm lint && pnpm test && pnpm build` are clean.
- [ ] The ticket's box in [TICKETS.md](TICKETS.md) is checked in the same commit.
