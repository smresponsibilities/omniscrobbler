# Connector Authoring Guide

## Overview

Connectors are the only site-specific code in the project. There are three kinds:

1. **Generic video connector** – the default. Finds the largest `<video>` element on the page, reads `currentTime`/`duration`/`paused`, and takes the title from `document.title` plus Open Graph and JSON-LD metadata.
2. **Generic reading connector** – tracks scroll depth of the main content column plus a dwell timer, and pulls chapter numbers from the URL with a small ordered list of regexes.
3. **Site connectors** – small modules that override only the fields the generic connector gets wrong for that site.

## The Connector Interface

The `Connector` interface is defined in `src/types.ts`:

```ts
export interface Connector {
  id: string;                    // unique identifier (e.g., 'asurascans', 'toonily')
  kind: MediaKind;               // 'movie' | 'show' | 'anime' | 'manga' | 'novel'
  matches: string[];             // URL patterns this connector claims to handle
  read(): MediaState | null;      // called on an interval by the content-script host
}
```

### Key Rules

1. **Selector Priority Order** (from `ARCHITECTURE.md` section 4):
   - Prefer stable, semantic sources in this order:
     1. JSON-LD (`<script type="application/ld+json">` with `@type` of `Movie`, `TVEpisode`, `VideoObject`)
     2. Open Graph meta tags (`og:title`, `og:image`, etc.)
     3. `aria-label`
     4. `data-*` attributes
     5. Visible text (fallback)
   - **Never** depend on generated class names or fragile CSS selectors.

2. **Null on Missing** – A connector must return `null` when it cannot determine what is being played. A wrong guess pollutes the user's history; a missing scrobble is simply ignored and can be recovered later.

3. **Read Implementation** – The `read()` method receives the current DOM snapshot and must return a `MediaState` object (or `null` if nothing is playing). The method should:
   - Find the appropriate element based on the `matches` array
   - Extract the title (from `document.title`, Open Graph, or JSON-LD)
   - Determine the `kind` (`movie`, `show`, `anime`, `manga`, `novel`)
   - Return a `MediaState` with `position`, `duration`, `progress`, `paused`, and `capturedAt`

## Template File

Use the following template as a starting point for new connectors:

```ts
import type { Connector, MediaState } from '../types';
import { readReadingState, type DocumentLike } from './generic-reading';

/** Match patterns for the sites this connector claims */
const matches: string[] = [
  // Add your URL patterns here, e.g.:
  // 'https://example.com/*',
  // 'https://reader.example.com/*',
];

export const my-connector: Connector = {
  id: 'my-connector',
  kind: 'manga', // or 'movie', 'show', 'anime', 'novel'
  matches,
  read() {
    // Implementation: find the element, extract title, set kind, return MediaState
    // See src/connectors/generic-reading.ts for patterns
    return null; // placeholder – implement this
  },
};
```

## Test Workflow

Follow the pattern established in `src/connectors/*`:

1. **Fixtures** – Save HTML snapshots of pages you want to test (in `src/connectors/fixtures/`).
2. **Tests** – Write tests in `src/connectors/<connector-name>/<name>.test.ts` that:
   - Import the connector
   - Call `read()` with a mocked `DocumentLike`
   - Assert the returned `MediaState` matches expectations
3. **Run** – Execute `pnpm test` to ensure all tests pass.

## Example: Simple Manga Connector

A minimal example for a manga site:

```ts
import type { Connector, MediaState } from '../types';
import { readReadingState, type DocumentLike } from './generic-reading';

const matches: string[] = ['https://manhwa.example.com/*'];

export const manhwa: Connector = {
  id: 'manhwa',
  kind: 'manga',
  matches,
  read() {
    const doc = document as unknown as DocumentLike;
    const state = readReadingState(doc, location.href, Date.now(), 0);
    if (!state) return null;
    state.kind = 'manga';
    state.rawTitle = doc.querySelector('meta[property="og:title"]').getAttribute('content') ?? doc.title;
    state.position = 0; // no scroll data in reading mode
    state.duration = 0;
    state.progress = 0;
    state.paused = false;
    state.capturedAt = Date.now();
    return state;
  },
};
```

## Getting Started

1. Copy the template to `src/connectors/your-connector.ts`
2. Update the `matches` array with your target URLs
3. Implement the `read()` method according to the selector priority rules
4. Add tests in `src/connectors/your-connector/test.ts`
5. Run `pnpm test` to verify everything passes

## Acceptance Criteria

- ✅ Someone who has never seen the repo can add a connector using only `docs/CONNECTORS.md` and the template
- ✅ The connector implements the `Connector` interface correctly
- ✅ The connector returns `null` when it cannot determine the content
- ✅ Tests cover the `read()` method with realistic fixtures
- ✅ The connector follows the selector priority order (JSON-LD → Open Graph → aria-label → data-* → text)