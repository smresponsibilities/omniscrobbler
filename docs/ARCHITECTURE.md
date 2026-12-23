# Architecture — OmniScrobbler

**Current repair specification:** [Consolidated Parts 1–4 audit](research/CONSOLIDATED_EXTENSION_AUDIT.md)
contains DEF-001 through DEF-028, dependencies and release gates. CS-092 is merged; all
follow-up IDs remain open. Treat earlier descriptions as historical where they conflict.

**Current sequencing:** [Extension-first decisions and external review reconciliation](research/EXTENSION_FIRST_DECISIONS.md)
controls conflicting roadmap and language proposals. The extension remains pure TypeScript;
desktop Go/Rust selection is deferred until extension reliability and browser gates.

**Independent review:** [Cross-platform contracts and security review](research/CROSS_PLATFORM_CONTRACTS.md)
and [external LLM review handoff](research/EXTERNAL_REVIEW_HANDOFF.md). These identify proposed
changes and unresolved security/architecture questions, not shipped features.

Status: historical implementation baseline. The consolidated repair specification overrides
known unsafe or obsolete contracts. Changes remain ticket-driven and test-first.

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
      |  view helpers, no browser APIs
      v
      shared formatting, routing, tokens  src/ui/*
```

Each layer talks to its neighbours only through the types in `src/types.ts`. A connector never
knows a backend exists; a backend never parses a DOM.

The UI layer is split the same way. `src/ui/*` holds what both surfaces share and what can be
tested without a browser: number, duration and relative-time formatting, the options tab model,
connector grouping and labels, and the design tokens in `src/ui/theme.css`. `src/entrypoints/*`
holds the Svelte components that call the browser, plus the stats aggregation behind the stats
page. A view helper that needs `window`, `document` or a browser extension API belongs in
`src/entrypoints/*`, not here.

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
  creator?: string;           // reading: the author or byline the page names (books, AO3)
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
  /** earliest wall-clock time the next delivery attempt is allowed (backoff, or Retry-After) */
  nextAttemptAt?: number;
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
  /** false for the webhook: it takes the event as it stands, so it needs no resolved title */
  needsResolution?: boolean;
  isConnected(): Promise<boolean>;
  connect(): Promise<void>;   // auth flow is backend-specific, see section 3a; stores tokens in storage
  disconnect(): Promise<void>;
  search(query: string, kind: MediaKind): Promise<ResolvedMedia[]>;
  scrobble(event: ScrobbleEvent): Promise<void>;  // throws on failure; must be idempotent
}
```

`scrobble()` is a single call per `ScrobbleEvent` — one completed movie, episode, or chapter — not
a streaming start/pause/stop session. The tracker already made the "this was consumed" decision
before the event reaches a backend, so every adapter's job is to translate one finished event into
whatever call(s) its service needs to record that, in one round trip.

Provider now playing is a separate, opt-in lifecycle owned by one occurrence. A destination's
`settings.nowPlaying[id]` must be `true` and its capabilities must declare `supportsNowPlaying`;
otherwise no now-playing call is sent and completion-only history remains the default. The tracker
emits explicit start, pause and stop transitions for the occurrence, and the core records a durable
pending receipt before dispatch. A repeated phase is never resent; an interrupted or uncertain
attempt is never replayed as a stale start. A stop is sent at no more than 79% progress so a
provider's 80% history threshold treats it as a pause: the completion delivery remains the only
history write for the occurrence. Account changes, disconnects and cancellation never redirect or
replay an existing occurrence.

## 3a. Backend API specifics (historical baseline; revalidate before changes)

Legacy authentication flows below require review against RFC 9700 and provider documentation;
see [cross-platform contracts and security review](research/CROSS_PLATFORM_CONTRACTS.md).

Every backend needs a registered application. Client IDs are not secret and ship in
`app.config.ts` per AGENTS.md section 2. Where a service's own docs require a client secret for a
flow this project cannot avoid, that secret is exposed the same way every open-source client of
that service exposes it (Kodi, Plex, and the Trakt/Simkl CLIs listed in RESEARCH.md all ship
theirs in source) — it is not a real secret for a public client, and the ticket for that backend
says so explicitly rather than pretending otherwise.

| Backend | Auth flow | Needs a client secret in the extension? | Scrobble call |
|---|---|---|---|
| Trakt | Device code (`POST https://api.trakt.tv/oauth/device/code`, poll `POST /oauth/device/token`) | Yes — `/oauth/device/token` requires it | `POST /scrobble/stop` once, `progress: 100` |
| AniList | Implicit grant (`GET https://anilist.co/api/v2/oauth/authorize?response_type=token`) via `identity.launchWebAuthFlow` | No — implicit grant has no token endpoint | `SaveMediaListEntry` GraphQL mutation |
| Simkl | Public PKCE (`code_challenge_method=S256`) | No | `POST /sync/history` (this is the history-add endpoint, not `/scrobble/*` — see note below) |
| MyAnimeList | Authorization Code with PKCE, **`code_challenge_method=plain`** (MAL supports no other method) | No, for an app registered as "native app" | `PATCH /anime/{id}/my_list_status` or `/manga/{id}/my_list_status` with `num_watched_episodes` / `num_chapters_read` |
| Kitsu | Resource Owner Password Credentials — the user types their Kitsu email and password into the extension's own connect screen, once | No | `PATCH /edge/library-entries/{id}` (JSON:API) with `progress` |
| NeoDB | Authorization Code, `redirect_uri=urn:ietf:wg:oauth:2.0:oob` (Mastodon-derived API; user pastes the shown code back into the extension) | Instance-dependent — treat as public, do not require one | `POST /api/me/shelf/mark` per RESEARCH.md item |

Detail per backend:

- **Trakt.** Headers on every call: `Content-Type: application/json`, `trakt-api-version: 2`,
  `trakt-api-key: <client_id>`, and once connected `Authorization: Bearer <access_token>`. Device
  flow: `POST /oauth/device/code` with `{client_id}` returns `{device_code, user_code,
  verification_url, expires_in, interval}`; show `user_code` and `verification_url` to the user;
  poll `POST /oauth/device/token` with `{code: device_code, client_id, client_secret}` at
  `interval` seconds until it returns tokens or the code expires (~10 minutes). Refresh with
  `POST /oauth/token` grant_type `refresh_token`. Movie body:
  `{progress: 100, movie: {ids: {imdb | tmdb | trakt}}}`; episode body:
  `{progress: 100, episode: {ids: {tvdb | trakt}}}`. Movie and show search:
  `GET /search/movie` or `/search/show` with `?query=`.
- **AniList.** Single GraphQL endpoint `POST https://graphql.anilist.co` for everything, search
  included (`Page(perPage) { media(search: $q, type: ANIME|MANGA) { id title { romaji english }
  synonyms seasonYear episodes chapters } }`). Auth header `Authorization: Bearer <token>`. Access
  tokens are valid for 1 year and AniList issues **no refresh token** — `connect()` must re-run the
  full implicit flow when a call returns 401, there is no silent refresh path for this backend.
  AniList access tokens grant full account access; there are no scopes to request.
- **Simkl.** Query params `client_id`, `app-name`, `app-version` are required on every request in
  addition to the `Authorization: Bearer` header. `/sync/history` accepts arrays of `movies` and
  `shows` (shows nest `seasons[].episodes[]`), each entry taking any of `imdb`/`tmdb`/`tvdb`/
  `mal`/`anidb`/`anilist`/`kitsu`/`simkl` ids. There is a true `/scrobble/start`/`/pause`/`/stop`
  trio for real-time players, but since this project's tracker already decided the event is
  complete, `/sync/history` (a direct "record this watch event" call) is the correct single-shot
  endpoint — do not build a start/stop session for it.
- **MyAnimeList.** PKCE `code_verifier` is 43–128 characters; because only `plain` is supported,
  `code_challenge` **equals** `code_verifier` verbatim (there is no SHA-256 step — do not add one).
  Token endpoint `POST https://myanimelist.net/v1/oauth2/token`. List update:
  `PATCH https://api.myanimelist.net/v2/anime/{id}/my_list_status` with
  `num_watched_episodes=<n>`, or the manga equivalent with `num_chapters_read=<n>`. Search:
  `GET /v2/anime?q=` or `/v2/manga?q=`.
- **Kitsu.** `POST https://kitsu.io/api/oauth/token` with
  `{grant_type: 'password', username, password}`. This is the one backend with no OAuth consent
  screen — the credentials go straight from the extension's own connect form to Kitsu's official
  token endpoint over HTTPS and are discarded immediately after; only the returned
  `access_token`/`refresh_token` pair is stored, never the password. Progress update:
  `PATCH /edge/library-entries/{id}` JSON:API body
  `{data: {type: 'libraryEntries', id, attributes: {progress: n}}}`. Search:
  `GET /edge/anime?filter[text]=` or `/edge/manga?filter[text]=`.
- **NeoDB.** Federated — the user supplies their instance URL (default `https://neodb.social`).
  App registration is a one-time `POST /api/v1/apps` (Mastodon-shaped) done lazily on first
  connect per instance, cached by instance URL. Authorize with `redirect_uri:
  'urn:ietf:wg:oauth:2.0:oob'`; the instance shows the user a code to paste back into the
  extension, exchanged at `POST /oauth/token`. Marking an item consumed:
  `POST /api/me/shelf/mark` with `{item_id, shelf_type, status}` — the exact `item_id` must come
  from that instance's own search first (`GET /api/catalog/search?query=`), since NeoDB ids are
  instance-local.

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

**Injection is permission-gated per origin, never static.** AGENTS.md section 2 forbids default
`<all_urls>` access, which means the manifest declares **no** `content_scripts` entry at all — not
even for the curated sites in CS-029/CS-030. Every origin, curated or generic, is injected the
same dynamic way:

1. The user grants one origin — from the popup's "track this site" toggle (CS-011) for an
   arbitrary site, or from the options page's connector list (CS-012) for a curated one — via
   `browser.permissions.request({origins: [originPattern]})`.
2. On grant, the background registers a persistent dynamic content script for that origin with
   `browser.scripting.registerContentScripts([{id: originPattern, matches: [originPattern], js:
   ['content-script.js'], runAt: 'document_idle'}])`. This persists across browser restarts —
   registration happens once at grant time, not on every page load.
3. The **same** `content-script.js` bundle runs everywhere it is registered. At runtime it picks
   the first site connector whose `matches` fits `location.href`; if none matches, it falls back to
   the generic connector, choosing between the two generic connectors by page shape: if the page
   has a `<video>` element at least 60 seconds long, use generic-video; otherwise, if the page has
   a scrollable content column of substantial text or sequential images, use generic-reading;
   otherwise the connector host reads nothing and sends no heartbeat.
4. Revoking (options page, "stop tracking this site") calls
   `browser.scripting.unregisterContentScripts({ids: [originPattern]})` then
   `browser.permissions.remove`.

This means a curated connector (CS-029/CS-030) and "generic video connector on some other site the
user turned on manually" go through the identical grant-and-register path — a site connector is
purely a better `read()` implementation selected at runtime, never a different permission model.

Selector rules, learned from every project in RESEARCH.md that fights DOM churn:

- Prefer stable, semantic sources in this order: JSON-LD, Open Graph meta tags, `aria-label`,
  `data-*` attributes, then visible text. Never depend on generated class names.
- A connector returns `null` rather than a guess. A missing scrobble is recoverable; a wrong one
  pollutes the user's history.
- A connector is pure DOM reading. No network calls, no storage writes, no title cleanup.

Registration is a static array in `src/connectors/index.ts`, and the array order **is** the claim
order: `pickConnector` walks it and the first connector whose `matches` fits `location.href` wins,
so two connectors claiming the same origin conflict silently in favour of the earlier one. The
generic fallbacks are not in the array; they are chosen by page shape after every registered
connector has declined, so a connector that claims too much quietly disables both generics for
that origin. `dynamic` stays last for exactly that reason: it claims several hundred domains and
exists only to fill the gap a more accurate connector has already refused.

A connector with `matches: []` targets a CMS template rather than a domain (Madara, MangaStream,
DooPlay, PsyPlay and the book template do this, because the sites running those themes hop domains
constantly). The registry can never select such a connector, so it needs a detection path of its
own — a probe on the theme's markup or its global object, running after pattern matching and
before the generics. A template connector with no probe is a module that compiles, tests green,
and never runs.

Host permissions for site connectors are **optional** and requested from the options page when the
user enables the site.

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
  is at least 0.9, when progress reaches the end, or when the reader navigates forward to
  another numbered chapter of the same title and connector. Forward navigation records the
  chapter left if not already recorded, and opens a separate session for the new chapter.
  Backward navigation is not completion evidence; chapter dwell and scrobbled state reset.
- Long-strip webtoons and paginated readers both reduce to the same `progress` number, so no
  separate rule is needed.

Both:

- A session is abandoned if no heartbeat arrives for 5 minutes; its progress is kept so a resumed
  session continues rather than restarts.
- The session lives in `browser.storage.local` under the `session` key (not the `storage.session`
  API — that area is trusted-context-only by default, needs an extra `setAccessLevel` call, and
  buys nothing here since this state is never read by a content script), never in a service worker
  variable, because MV3 workers are killed at will. Persisting to `local` also means a paused show
  survives a full browser restart, which is a feature, not a side effect.

## 6. Idempotency

`ScrobbleEvent.id` is a stable SHA-256 digest of `kind | title | season | episode | chapter |
day-bucket`, where the day bucket is the UTC date of `createdAt` and `title` is the raw page title
as captured. The tracker stamps the id before the resolver runs, so the captured title is what it
has; hashing it also keeps two genuinely different pages as two events, which is the behaviour a
scrobbler wants (CS-067). Consequences:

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
4. **Search** — a connected backend's own search endpoint for that `MediaKind`. Reusing the
   backend's search is one less dependency and guarantees the returned ID is the one that backend
   accepts. More than one connected backend can support the same `MediaKind` (AniList and MAL both
   support anime and manga; Trakt and Simkl both support movies and shows) — resolution always
   queries the registry order in `src/backends/index.ts` and uses the **first connected** backend
   for that kind, never all of them and never a user-configurable choice. This is a single fixed
   priority list, deterministic and one line to implement, not a setting.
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
- Provider now playing is separate from the queue: start, pause and stop calls are opt-in per
  destination, never a completion history write, and never retried after an uncertain attempt.
- Retry with exponential backoff — 1, 2, 4, 8, 16, 32 minutes — capped at 6 attempts, after which
  the event goes to `status: 'failed'` and stays visible in the history UI with a manual retry.
  Never silently drop.
- HTTP 429 respects `Retry-After`, which per RFC 7231 is either an integer seconds count or an
  HTTP-date — parse both (`Number(header)` first, fall back to
  `new Date(header).getTime() - Date.now()`) — and use whichever value is larger than the current
  backoff step, never smaller. Auth failures (401/403) mark the backend disconnected and
  surface a badge rather than burning retries.

## 9. Storage layout

`browser.storage.local`:

| Key | Value |
|---|---|
| `settings` | global settings, cleanup rules, thresholds |
| `connectors` | per-connector enable/disable state |
| `backends:<id>` | tokens, account name, connection status |
| `session` | current tracker session state, if any (section 5) |
| `now-playing` | occurrence-owned provider now-playing receipts, bounded to 100 occurrences |
| `queue` | `ScrobbleEvent[]` awaiting delivery |
| `history` | delivered events, newest first, capped at 5000 |
| `resolve:<key>` | resolver cache entries |
| `alias:<key>` | user-confirmed title mappings |

`// ponytail: whole-array read/write per queue mutation; move queue and history to IndexedDB if
either exceeds ~5k entries or writes become visible in the UI.`

Export and import of the full store as JSON is a first-class feature, not an afterthought:
RESEARCH.md documents a dozen separate projects that exist only because histories are trapped.

## 10. Permissions

`manifest.json` declares no `content_scripts` and no `host_permissions` at all. Its `permissions`
array holds exactly `storage`, `alarms`, `scripting`, `identity` (for the AniList, Simkl, MAL, and
NeoDB OAuth flows) and `activeTab` — the first four grant access to no page's content, and
`activeTab` is what lets the popup read the current tab's URL to offer its "track this site"
toggle, for that tab only and only after the user clicks the extension. It replaces `tabs`, which
would expose the URL of every open tab (docs/AUDIT.md). All
site access is `optional_host_permissions: ['*://*/*']` — a single wildcard entry. Chrome allows
`permissions.request` to grant any origin that is a *subset* of a declared optional pattern, so
this one wildcard is sufficient for every runtime request in section 4, curated connector or
arbitrary site alike; there is no separate manifest entry per curated site to keep in sync. A
freshly installed extension holds zero *granted* host permissions; granting happens one origin at
a time, only through the flows in section 4. Anything broader — a static `content_scripts` entry,
a default-granted host permission, an actually-granted `<all_urls>` — is a bug, not a shortcut.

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
- Connectors: parse a stubbed document, or a short HTML string through `linkedom` (already a
  devDependency), since live sites cannot be a CI dependency.
- Registry: every connector module with a non-empty `matches` is present in
  `src/connectors/index.ts`, and nothing claims an origin an earlier entry already claims. A
  connector that is written but never registered is invisible to every other test.
- View helpers: the pure functions in `src/ui/*` are unit-tested directly, and the Svelte surfaces
  render their presentational views to markup and assert on the states that have distinct text
  (playing, nothing playing, permission denied, queue failure). The views take their data as
  props; the fetching lives in a thin container, because a component that reads storage in
  `onMount` cannot be rendered in a test at all.

`pnpm lint && pnpm test && pnpm build` is the gate today. `pnpm check` (`svelte-check`) reports
errors and is not yet part of it; CS-060 clears them and adds it.

Manual smoke test before any release: one video site, one reading site, one connected backend,
airplane mode on and off.
