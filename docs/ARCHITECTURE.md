# Architecture — Content Scrobbler

Status: design baseline for implementation. Everything here is a decision, not a suggestion.
If an implementation needs to deviate, that is a ticket, not an improvisation.

Read [../AGENTS.md](../AGENTS.md) for the working rules and [PLAN.md](PLAN.md) for sequencing.

---

## 1. One-paragraph summary

A content script watches the page you are on and reports a small `MediaState` heartbeat while
you watch or read. A background service worker turns that stream of heartbeats into
`ScrobbleEvent`s using explicit threshold rules, resolves the messy on-page title to canonical
service IDs, appends the event to a durable local queue, and drains that queue into whichever
backend adapters the user has connected. Nothing leaves the browser except the direct calls to
those services. With no service connected the extension is still a complete personal history log.

## 2. Layers

```
 page (site DOM)
      |  DOM + <video>.currentTime
      v
[1] CONNECTOR (content script)        src/connectors/*
      |  MediaState heartbeat every 10 s (runtime.sendMessage)
      v
[2] TRACKER (service worker)          src/core/tracker.ts
      |  ScrobbleEvent when threshold rules fire
      v
[3] RESOLVER                          src/core/resolver/*
      |  ResolvedMedia (ids + confidence) or a pending-confirmation record
      v
[4] QUEUE (durable, offline-first)    src/core/queue.ts
      |  drained on alarm / on network return
      v
[5] BACKEND ADAPTERS                  src/backends/*
      |  HTTP to Trakt / AniList / Simkl / MAL / Kitsu / NeoDB / webhook
      v
   the user's tracking services

[6] UI (popup, options, history)      src/entrypoints/*
```

Each layer talks to its neighbours only through the types in `src/types.ts`. A connector never
knows a backend exists; a backend never parses a DOM.

## 3. Data contracts

These live in `src/types.ts` and are created in CS-002. Changing them is its own ticket.

```ts
export type MediaKind = 'movie' | 'show' | 'anime' | 'manga' | 'novel';

/** What the page currently shows. Emitted by a connector, ~every 10 s. */
export interface MediaState {
  connectorId: string;        // 'generic-video', 'netflix', 'mangadex', ...
  kind: MediaKind;
  url: string;
  rawTitle: string;           // exactly what the page said, never cleaned here
  season?: number;
  episode?: number;
  chapter?: number;           // reading: may be fractional, e.g. 12.5
  volume?: number;
  year?: number;
  /** video: seconds. reading: undefined. */
  position?: number;
  duration?: number;
  /** 0..1. video: position/duration. reading: scroll depth or page/pages. */
  progress: number;
  paused: boolean;
  capturedAt: number;         // Date.now()
}

/** A decision that something was consumed. Produced by the tracker. */
export interface ScrobbleEvent {
  id: string;                 // idempotency key, see section 6
  state: MediaState;
  resolved?: ResolvedMedia;
  status: 'pending' | 'needs-confirmation' | 'queued' | 'sent' | 'failed';
  attempts: number;
  lastError?: string;
  createdAt: number;
  /** per-backend delivery state, so a partial failure never re-sends to a backend that took it */
  delivered: Record<string, 'ok' | 'failed' | undefined>;
}

/** Canonical identity of the title, after resolution. */
export interface ResolvedMedia {
  kind: MediaKind;
  title: string;              // cleaned, canonical
  year?: number;
  ids: Partial<Record<'tmdb' | 'imdb' | 'trakt' | 'simkl' | 'anilist' | 'mal' | 'kitsu' | 'mangadex' | 'neodb', string | number>>;
  confidence: number;         // 0..1
  source: 'cache' | 'alias' | 'search' | 'user' | 'llm';
}

export interface Connector {
  id: string;
  kind: MediaKind;
  /** match patterns for the sites this connector claims */
  matches: string[];
  /** called on an interval by the content-script host; return null when nothing is playing */
  read(): MediaState | null;
}

export interface Backend {
  id: string;                 // 'trakt', 'anilist', ...
  supports: MediaKind[];
  isConnected(): Promise<boolean>;
  connect(): Promise<void>;   // OAuth, stores tokens in storage
  disconnect(): Promise<void>;
  search(query: string, kind: MediaKind): Promise<ResolvedMedia[]>;
  scrobble(event: ScrobbleEvent): Promise<void>;  // throws on failure; must be idempotent
}
```

## 4. Connectors

A connector is the only site-specific code in the project, and there are exactly three kinds:

1. **Generic video connector** — the default. Finds the largest `<video>` element on the page,
   reads `currentTime` / `duration` / `paused`, and takes the title from `document.title` plus
   Open Graph and JSON-LD metadata (`<script type="application/ld+json">` with `@type` of
   `Movie`, `TVEpisode`, `VideoObject`). This alone covers a surprising share of streaming sites
   and every site with a plain HTML5 player. Site connectors exist only to fix what it gets wrong.
2. **Generic reading connector** — tracks scroll depth of the main content column plus a dwell
   timer, and pulls chapter numbers from the URL with a small ordered list of regexes
   (`/chapter-(\d+(?:\.\d+)?)/`, `/ch(?:apter)?[._-]?(\d+)/i`, `/\/(\d+)(?:\/|$)/`).
3. **Site connectors** — a small module that overrides only the fields the generic connector
   gets wrong for that site. Prefer three lines of selector overrides over a whole new reader.

Selector rules, learned from every project in RESEARCH.md that fights DOM churn:

- Prefer stable, semantic sources in this order: JSON-LD, Open Graph meta tags, `aria-label`,
  `data-*` attributes, then visible text. Never depend on generated class names.
- A connector returns `null` rather than a guess. A missing scrobble is recoverable; a wrong one
  pollutes the user's history.
- A connector is pure DOM reading. No network calls, no storage writes, no title cleanup.

Registration is a static array in `src/connectors/index.ts`. Host permissions for site
connectors are **optional** and requested from the options page when the user enables the site.

## 5. Scrobble rules (the tracker)

Video, following the Trakt convention that every player in the field already uses:

- Start a session when `progress > 0` and `paused === false`.
- Scrobble when `progress >= 0.80`, or when the player reaches the end.
- Require `duration >= 60` seconds, to skip trailers and autoplaying previews.
- Ignore states where `duration` is `0`, `NaN`, or `Infinity` (live streams, ad breaks).
- Seeking backwards does not un-scrobble. One scrobble per session, ever.
- A change of `rawTitle` or of `season`/`episode` ends the session and starts a new one.

Reading:

- Scrobble a chapter when dwell time on that chapter is at least 30 seconds **and** scroll depth
  is at least 0.9, or when the reader navigates to the next chapter of the same title.
- Long-strip webtoons and paginated readers both reduce to the same `progress` number, so no
  separate rule is needed.

Both:

- A session is abandoned if no heartbeat arrives for 5 minutes; its progress is kept so a resumed
  session continues rather than restarts.
- The session lives in `browser.storage.session` (or `local` on Firefox), never in a service
  worker variable, because MV3 workers are killed at will.

## 6. Idempotency

`ScrobbleEvent.id` is a stable hash of `kind | canonicalTitle | season | episode | chapter |
day-bucket`, where the day bucket is the UTC date of `createdAt`. Consequences:

- Re-watching an episode tomorrow produces a new event.
- Two rapid triggers on the same episode, or a retry after a network error, collapse into one.
- Every backend adapter must tolerate the same event id being sent twice and must not create a
  duplicate history entry — check before insert where the service API allows it.

## 7. Resolver

Turning `rawTitle` into service IDs is the hardest part of this project (RESEARCH.md, Part 4).
Ordered pipeline, first hit wins:

1. **Cache** — `resolve:<connectorId>:<normalizedTitle>` in storage. Titles repeat constantly;
   this removes the vast majority of lookups.
2. **User alias map** — explicit `rawTitle -> ResolvedMedia` entries the user has confirmed once.
3. **Cleanup rules** — an ordered list of regex replacements (strip `1080p`, `S02E05`, `- Watch
   Online`, site names, bracketed groups, trailing separators) that produces a search query.
   Ships with sane defaults and is user-editable, the way Pano Scrobbler does it.
4. **Search** — the connected backend's own search endpoint for that `MediaKind` (AniList GraphQL
   for anime/manga, Trakt search for movies/shows). Reusing the backend's search is one less
   dependency and guarantees the returned ID is the one that backend accepts.
5. **Score** — Dice coefficient on bigrams between the cleaned query and each candidate title,
   including candidate synonyms and alternative romanizations, with a bonus when the year or
   episode count matches. Take the best score as `confidence`.
6. **Decide** — `confidence >= 0.85` resolves automatically. Below that, the event is stored with
   `status: 'needs-confirmation'` and the popup shows a one-tap picker. Confirming writes an
   alias so the question is never asked twice.

Optional Phase 7 step, off by default: if the user supplies their own OpenAI-compatible endpoint
and key (for example Ox Alpha via OpenRouter), a low-confidence title may be sent to that model
to pick among the candidate list. It must be strictly a tie-breaker over candidates already
returned by step 4, never a source of IDs on its own, and the model's answer is still capped at
`confidence: 0.84` so it always shows in the confirmation UI until the user accepts it once.

## 8. Queue and delivery

- The queue is an array of `ScrobbleEvent` in `browser.storage.local` under `queue`.
- An event is appended **before** any network call, always.
- Drain triggers: a `browser.alarms` alarm every 5 minutes, the `online` event, and an explicit
  "sync now" button.
- Each drain sends every `queued` event to every connected backend that `supports` its `kind`,
  recording per-backend results in `delivered`, so a Trakt outage never re-sends to AniList.
- Retry with exponential backoff — 1, 2, 4, 8, 16, 32 minutes — capped at 6 attempts, after which
  the event goes to `status: 'failed'` and stays visible in the history UI with a manual retry.
  Never silently drop.
- HTTP 429 respects `Retry-After`. Auth failures (401/403) mark the backend disconnected and
  surface a badge rather than burning retries.

## 9. Storage layout

`browser.storage.local`:

| Key | Value |
|---|---|
| `settings` | global settings, cleanup rules, thresholds |
| `connectors` | per-connector enable/disable state |
| `backends:<id>` | tokens, account name, connection status |
| `queue` | `ScrobbleEvent[]` awaiting delivery |
| `history` | delivered events, newest first, capped at 5000 |
| `resolve:<key>` | resolver cache entries |
| `alias:<key>` | user-confirmed title mappings |

`// ponytail: whole-array read/write per queue mutation; move queue and history to IndexedDB if
either exceeds ~5k entries or writes become visible in the UI.`

Export and import of the full store as JSON is a first-class feature, not an afterthought:
RESEARCH.md documents a dozen separate projects that exist only because histories are trapped.

## 10. Permissions

`manifest.json` requests only `storage`, `alarms`, and `identity` (for OAuth flows). All site
access is `optional_host_permissions`, requested at the moment the user enables a connector.
Anything broader is a bug.

## 11. Failure model

| Failure | Behaviour |
|---|---|
| Site DOM changed, connector returns `null` | No scrobble. Options page shows a per-connector "last seen" timestamp so breakage is visible |
| Service worker killed mid-session | Session state is in storage; the next heartbeat resumes it |
| Network offline | Events sit in the queue; drain on the `online` event |
| Backend 5xx or 429 | Backoff per section 8 |
| Token expired | Refresh once, then mark disconnected and badge the toolbar icon |
| Title cannot be resolved | Event is kept as `needs-confirmation` forever; the user resolves it in the popup at leisure |
| Two tabs playing at once | The tab that most recently sent a non-paused heartbeat wins; the other session is suspended, not deleted |

## 12. Testing

`vitest`, unit level, no browser automation in CI:

- Tracker rules: given a scripted array of `MediaState` heartbeats, assert exactly which
  `ScrobbleEvent`s come out. This is the highest-value test in the project.
- Idempotency: the same episode twice in a day yields one event, tomorrow yields two.
- Resolver scoring: a table of messy real titles from RESEARCH.md sites mapped to expected
  matches, asserting the confidence threshold behaves.
- Queue: backoff schedule and per-backend `delivered` bookkeeping under simulated failures.
- Connectors: parse saved HTML fixtures, since live sites cannot be a CI dependency.

Manual smoke test before any release: one video site, one reading site, one connected backend,
airplane mode on and off.
