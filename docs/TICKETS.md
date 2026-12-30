# Tickets — OmniScrobbler

**Current execution ledger (2026-12-09):** [Plan reconciliation and remaining work](PLAN_RECONCILIATION.md)
separates merged foundation, PR #44 implementations, remaining engineering, and manual release gates.

The executable backlog. One ticket per agent session. Check the box in the same commit that
implements it. Anything discovered out of scope is appended at the bottom as a new `CS-xxx`
entry — never fixed inline.

Every ticket is self-contained on purpose: files, contract, and acceptance criteria are stated
so an agent can execute it with no conversation history. Estimates are model requests against
the ~1000/day Ox Alpha budget described in [../AGENTS.md](../AGENTS.md).

Before starting any ticket: read [ARCHITECTURE.md](ARCHITECTURE.md), then read every file the
ticket names, in full.

**This is test-driven development.** For every ticket below except the plain-type/config ones
(CS-002, CS-005), write the test file(s) named in `Files` first, from the `Acceptance` bullets,
confirm they fail for the right reason against a stub, then implement to green — the full rule is
in [../AGENTS.md](../AGENTS.md) section 4. Where a ticket names a `Reference:` line, read that file
in `_ref/` before writing its test — it is the proven pattern this ticket's test should follow the
shape of, not code to copy.

---

## Phase 0 — Foundation

### CS-001 — Scaffold the extension project
- [x] **Depends on:** nothing · **Est:** 15
- **Goal:** A WXT + TypeScript + Svelte 5 extension that builds and loads, and nothing more.
- **Files:** `package.json`, `wxt.config.ts`, `tsconfig.json`, `src/entrypoints/background.ts`,
  `src/entrypoints/popup/`, `.gitignore`
- **Do:** `pnpm dlx wxt@latest init` with the svelte-ts template, then delete every demo file,
  counter, and asset it generates. Set the extension name, description, and version `0.0.1`. In
  `wxt.config.ts`'s `manifest` block: `permissions: ['storage', 'alarms', 'scripting',
  'identity']`, `optional_host_permissions: ['*://*/*']`, and no `host_permissions` key and no
  `content_scripts` entry at all — injection is entirely dynamic, per ARCHITECTURE.md section 4.
  There is no `src/entrypoints/content.ts` static entrypoint in this ticket; CS-006 creates the
  content-script *bundle* but it is registered at runtime, not declared in the manifest.
- **Acceptance:** `pnpm build` emits a loadable MV3 bundle in `.output/chrome-mv3`; loading it
  unpacked in Chrome shows an empty popup and no console errors; the extension's details page in
  `chrome://extensions` shows zero granted site access.

### CS-002 — Shared types
- [x] **Depends on:** CS-001 · **Est:** 10
- **Goal:** The contracts every other ticket depends on.
- **Files:** `src/types.ts`
- **Do:** Transcribe `MediaKind`, `MediaState`, `ScrobbleEvent`, `ResolvedMedia`, `Connector`,
  `Backend` exactly as written in ARCHITECTURE.md section 3. Types only — no logic, no classes.
- **Acceptance:** `pnpm exec tsc --noEmit` passes; no runtime code is emitted from this file.

### CS-003 — Typed storage wrapper
- [x] **Depends on:** CS-002 · **Est:** 15
- **Goal:** One place that knows the storage key layout, so no other module builds key strings.
- **Files:** `src/core/storage.ts`, `src/core/storage.test.ts`
- **Do:** Export `get<K>(key)`, `set<K>(key, value)`, `update<K>(key, fn)` over
  `browser.storage.local`, keyed by the table in ARCHITECTURE.md section 9, with per-key value
  types. `update` must read-modify-write in one call so concurrent callers do not clobber.
- **Acceptance:** A test with a fake storage backend proves two interleaved `update` calls both
  land. `// ponytail:` comment records the whole-array rewrite ceiling.

### CS-004 — Lint, format, test, CI
- [x] **Depends on:** CS-001 · **Est:** 10
- **Goal:** The checks that gate every later ticket.
- **Files:** `package.json` scripts, `.oxlintrc.json`, `.prettierrc`, `.github/workflows/ci.yml`
- **Do:** Scripts `lint`, `test`, `build`, `dev`. CI runs `pnpm install --frozen-lockfile`, then
  lint, test, build on pull requests and on pushes to `main`. No release automation yet.
- **Acceptance:** CI passes green on a pull request against an untouched `main`.

### CS-005 — License, README skeleton, contributing note
- [x] **Depends on:** CS-001 · **Est:** 8
- **Goal:** Make the repository legible to the first outside visitor.
- **Files:** `LICENSE`, `README.md`, `CONTRIBUTING.md`
- **Do:** GPL-3.0 (matching the Pano Scrobbler lineage the project is inspired by). README states
  what it does, what it does not do, install-from-source steps, and the privacy stance from
  AGENTS.md section 2. CONTRIBUTING points at AGENTS.md and TICKETS.md.
- **Acceptance:** README renders with no broken links; the privacy stance is stated in the first
  screen of text.

---

## Phase 1 — Detection

### CS-006 — Connector host content script and dynamic registration
- [x] **Depends on:** CS-002 · **Est:** 25
- **Goal:** The content-script side that runs one connector and heartbeats to the background, and
  the background-side machinery that puts it on a page at all. There is no manifest
  `content_scripts` entry (CS-001) — every injection is runtime-registered, per ARCHITECTURE.md
  section 4.
- **Files:** `src/entrypoints/scrobbler.content.ts`, `src/connectors/index.ts`,
  `src/core/site-registration.ts`, `src/entrypoints/background.ts` (extend)
- **Do:**
  1. `src/entrypoints/scrobbler.content.ts`: `export default defineContentScript({registration:
     'runtime', main(ctx) { ... }})`. WXT builds this to `content-scripts/scrobbler.js` and does
     **not** auto-inject it — nothing runs until something calls
     `browser.scripting.registerContentScripts` (persistent) or `executeScript` (one-shot)
     referencing that path.
  2. Inside `main()`: pick the first connector in `src/connectors/index.ts` whose `matches` fits
     `location.href`; if none matches, pick generic-video if the page has a `<video>` at least 60
     seconds long, else generic-reading if the page has a scrollable main-content column, else do
     nothing. Call `read()` every 10 seconds and on `visibilitychange`. Send each non-null
     `MediaState` via `browser.runtime.sendMessage`. Stop the interval when the document is hidden
     for more than 5 minutes.
  3. `src/core/site-registration.ts`: `registerSite(originPattern)` calls
     `browser.scripting.registerContentScripts([{id: originPattern, matches: [originPattern], js:
     ['content-scripts/scrobbler.js'], runAt: 'document_idle'}])`; `unregisterSite(originPattern)`
     calls `unregisterContentScripts({ids: [originPattern]})`. These are the functions CS-011 and
     CS-012 call after `permissions.request`/`remove` — this ticket does not build that UI, only
     the two functions and the content script they point at.
  4. On extension startup, call `browser.scripting.getRegisteredContentScripts()` and log a count
     — this is how CS-012's "last successful read" timestamp knows a site is still registered
     after a browser restart.
  5. Wrap the connector's `read()` call in try/catch inside `main()`; a thrown exception logs once
     and does not stop later heartbeats — a broken connector must never break the page.
- **Reference:** `_ref/web-scrobbler/tests/mocks/webextension-polyfill.ts` for how to stub
  `browser.runtime.sendMessage`/`browser.scripting.*` in a `vitest` test without a real browser —
  this ticket's tests need the same kind of stub. `_ref/web-scrobbler/src/core/content/starter.ts`
  for how that project decides which connector definition applies to the current page, the same
  decision this ticket's step 2 makes between a site connector and the two generic ones.
- **Acceptance:** After `registerSite('*://example.com/*')`, a page on that origin with a playing
  `<video>` sends the background a heartbeat every 10 seconds; a page on an unregistered origin
  gets no content script at all; throwing from `read()` logs once and does not stop later
  heartbeats.

### CS-007 — Generic video connector
- [x] **Depends on:** CS-006 · **Est:** 25
- **Goal:** Detect video playback on any site with an HTML5 player.
- **Files:** `src/connectors/generic-video.ts`, `src/connectors/generic-video.test.ts`,
  `test/fixtures/*.html`
- **Do:** Choose the largest visible `<video>` by rendered area. Read `currentTime`, `duration`,
  `paused`. Title from, in order: JSON-LD (`@type` of `Movie`, `TVEpisode`, `VideoObject`),
  `og:title`, then `document.title`. Extract `season`/`episode` from JSON-LD fields when present.
  Return `null` when there is no video, when `duration` is not finite, or when `duration < 60`.
- **Reference:** `_ref/web-scrobbler/src/connectors/soundcloud.ts` for the fallback-selector-array
  shape (`const trackSelector = ['.primary', '[class*=fallback]']`) — same idea, applied here to
  finding the video element and its title instead of a track name.
- **Acceptance:** Fixture tests cover a JSON-LD episode page, an Open Graph movie page, a bare
  `<video>` page, and a live stream with `duration: Infinity` (must return `null`).

### CS-008 — Tracker: sessions and thresholds
- [x] **Depends on:** CS-003, CS-007 · **Est:** 30
- **Goal:** Turn a heartbeat stream into scrobble decisions. This is the core of the product.
- **Files:** `src/core/tracker.ts`, `src/core/tracker.test.ts`
- **Do:** Implement every rule in ARCHITECTURE.md section 5: 80% threshold, 60-second minimum
  duration, one scrobble per session, title or episode change starts a new session, 5-minute
  abandonment, backwards seeking does not un-scrobble. Session state persists via the storage
  wrapper, never in a module-level variable.
- **Reference:** `_ref/web-scrobbler/tests/background/song.test.ts` for the shape of a
  table-driven test over a stream of player-state objects — same technique this ticket's test
  needs, applied to `ScrobbleEvent` instead of a song object. `_ref/pano-scrobbler/composeApp/src/
  commonMain/kotlin/com/arn/scrobble/db/PendingScrobble.kt` for how a mature scrobbler models a
  not-yet-sent event, for comparison against this project's own `ScrobbleEvent` shape (do not
  adopt its fields, just note where the concerns overlap).
- **Acceptance:** Table-driven tests feed scripted heartbeat arrays and assert the exact
  `ScrobbleEvent` output for: normal completion, seek-to-end, pause and resume across the
  abandonment window, mid-session episode change, and a 45-second clip (no event).

### CS-009 — Idempotency keys
- [x] **Depends on:** CS-008 · **Est:** 10
- **Goal:** Make duplicate delivery impossible by construction.
- **Files:** `src/core/id.ts`, `src/core/id.test.ts`
- **Do:** Stable hash over `kind | canonicalTitle | season | episode | chapter | UTC day bucket`
  per ARCHITECTURE.md section 6. Use `crypto.subtle.digest` — no hashing dependency.
- **Acceptance:** Same episode twice in one UTC day yields one id; the same episode on the next
  day yields a different id; the test covers the UTC midnight boundary explicitly.

### CS-010 — Background message handling and event store
- [x] **Depends on:** CS-008, CS-009 · **Est:** 20
- **Goal:** Wire the service worker: receive heartbeats, run the tracker, persist events.
- **Files:** `src/entrypoints/background.ts`
- **Do:** Register the message listener at the top level of the worker so it survives restarts.
  Append produced events to `history` (Phase 1 has no queue yet). Two tabs playing at once resolve
  per ARCHITECTURE.md section 11.
- **Acceptance:** Manually watching 80% of a video adds exactly one entry to `history`; forcing
  the service worker to stop mid-video and resuming does not create a second session.

---

## Phase 2 — Local product

### CS-011 — Popup: now playing, recent, and "track this site"
- [x] **Depends on:** CS-010, CS-006 · **Est:** 30
- **Goal:** Show the user that the extension is working, and give the primary, most-discoverable
  entry point for turning it on anywhere.
- **Files:** `src/entrypoints/popup/App.svelte`, `src/entrypoints/popup/index.html`
- **Do:** Current session with a progress bar, then the last 10 history entries. Live-update via
  `browser.storage.onChanged`. Above that, read `location.origin` of the active tab
  (`browser.tabs.query({active: true, currentWindow: true})`) and show one toggle: "Track this
  site" — off if that origin has no registered content script, on if it does. Toggling on calls
  `browser.permissions.request({origins: [originPattern]})` then, only if granted,
  `registerSite(originPattern)` from CS-006; toggling off calls `unregisterSite` then
  `permissions.remove`. `originPattern` is `${url.protocol}//${url.hostname}/*`. No other settings
  here — those live in options.
- **Acceptance:** Popup reflects a playing video within one heartbeat and shows history when
  nothing is playing; toggling "track this site" on a fresh origin, reloading that tab, and
  playing a video produces a heartbeat with no other step; toggling off stops heartbeats from that
  origin immediately.

### CS-012 — Options page: connectors and granted sites
- [x] **Depends on:** CS-010, CS-006 · **Est:** 28
- **Goal:** The management view for every origin the popup's toggle (CS-011) has ever granted,
  plus one-click enable for the curated connectors from CS-029/CS-030.
- **Files:** `src/entrypoints/options/App.svelte`, `src/entrypoints/options/Sites.svelte`
- **Do:** Two lists sharing the same underlying `registerSite`/`unregisterSite` from CS-006 plus
  `permissions.request`/`remove` (the same primitives CS-011's popup toggle also calls
  independently — no code dependency between the two, just the same shared functions): (1) curated
  connectors — one row
  per entry in `src/connectors/index.ts` (excluding the two generic ones) with an enable toggle
  and its origin pattern shown; (2) other granted sites — read via
  `browser.permissions.getAll()` intersected with `browser.scripting.getRegisteredContentScripts()`
  so an origin only appears once, with a revoke button. Show a per-origin "last successful read"
  timestamp (from the connector's own storage write, not from this page) so breakage is visible.
- **Acceptance:** A freshly installed extension holds zero granted host permissions and both lists
  are empty; enabling a curated connector here and toggling "track this site" on some other origin
  from the popup both show up correctly in their respective list; revoking either one stops that
  origin's heartbeats and disappears from the list.

### CS-013 — History view with search and delete
- [x] **Depends on:** CS-011 · **Est:** 25
- **Goal:** The log is only useful if the user can read and correct it.
- **Files:** `src/entrypoints/options/History.svelte`
- **Do:** Paginated list, substring filter by title, delete one entry, delete all. Deleting is
  local only — it never un-scrobbles a remote service, and the UI must say so.
- **Acceptance:** 1000 seeded entries render without a visible stall; delete-all leaves the store
  in a valid, empty state.

### CS-014 — Export and import
- [x] **Depends on:** CS-013 · **Est:** 20
- **Goal:** History portability, the pain point RESEARCH.md documents a dozen projects solving.
- **Files:** `src/core/backup.ts`, `src/core/backup.test.ts`, options page button
- **Do:** Export the whole store as one JSON file with a `version` field. Import validates the
  version, then merges by `ScrobbleEvent.id` rather than overwriting.
- **Acceptance:** Export, wipe, import round-trips to an identical store; importing the same file
  twice changes nothing the second time.

### CS-015 — Release v0.1 "local mode"
- [x] **Depends on:** CS-011 to CS-014 · **Est:** 12
- **Goal:** A tagged, installable build with no accounts anywhere.
- **Files:** `.github/workflows/release.yml`, `CHANGELOG.md`
- **Do:** Tag-triggered workflow that builds and attaches the zip to a GitHub release.
- **Acceptance:** Pushing tag `v0.1.0` produces a downloadable zip that loads unpacked in Chrome.

---

## Phase 3 — First backends

### CS-016 — Backend registry, interface, and app config
- [x] **Depends on:** CS-002 · **Est:** 15
- **Goal:** One list of adapters, one shape they all satisfy, one place their client IDs live.
- **Files:** `src/backends/index.ts`, `app.config.ts`
- **Do:** Static registry, in this fixed order — `[trakt, simkl, anilist, mal, kitsu, neodb,
  webhook]` — which is also the search-priority order ARCHITECTURE.md section 7 step 4 depends on.
  Plus helpers `connectedBackends()` and `backendsFor(kind)`. No adapter implementations in this
  ticket; each backend module is a `throw new Error('not implemented')` stub until its own ticket
  lands. `app.config.ts` exports a `clients` object with one entry per
  backend (`trakt`, `anilist`, `simkl`, `mal`) holding the values from
  ARCHITECTURE.md section 3a — `clientId`, and `clientSecret` only where that backend's flow
  requires it (Trakt). These are placeholder strings (`'REPLACE_ME'`) until whoever ships a build
  registers a real application with each service; leave a comment at the top of the file linking
  to ARCHITECTURE.md section 3a and to each service's app-registration page. Kitsu and NeoDB need
  no entry here (Kitsu has no app registration step; NeoDB registers itself per instance at
  runtime, see CS-036).
- **Acceptance:** Types compile; `backendsFor('manga')` filters by `supports`; `app.config.ts` has
  exactly one placeholder entry per backend that needs one, each with a comment naming where to
  get the real value.

### CS-017 — Durable queue with backoff
- [x] **Depends on:** CS-003, CS-016 · **Est:** 30
- **Goal:** Never lose a scrobble. The one unforgivable bug lives here.
- **Files:** `src/core/queue.ts`, `src/core/queue.test.ts`
- **Do:** `enqueue(event)` appends before any network call. `drain()` sends each `queued` event to
  every connected backend supporting its `kind`, recording per-backend outcomes in `delivered`.
  Backoff 1, 2, 4, 8, 16, 32 minutes, capped at 6 attempts, then `status: 'failed'` and kept.
  Honour `Retry-After` on 429; on 401 or 403 mark the backend disconnected instead of retrying.
- **Reference:** `_ref/pano-scrobbler/composeApp/src/commonMain/kotlin/com/arn/scrobble/db/
  PendingScrobblesDao.kt` and `.../work/PendingScrobblesWork.android.kt` — a mature scrobbler's
  offline queue and its periodic-retry worker, the same problem this ticket solves. Read for the
  shape of the retry decision, not the Android `WorkManager` machinery, which has no TypeScript
  equivalent here (`browser.alarms`, wired up in CS-018, is this project's version of it).
- **Acceptance:** Simulated-failure tests assert the backoff schedule, that a backend which
  already returned `ok` is never re-sent, and that a failed event is retained rather than dropped.

### CS-018 — Drain scheduling
- [x] **Depends on:** CS-017 · **Est:** 12
- **Goal:** Drain the queue even though the service worker sleeps.
- **Files:** `src/entrypoints/background.ts`
- **Do:** `browser.alarms` every 5 minutes, plus the `online` event, plus a "sync now" message
  from the popup. Alarm registration at worker top level so it survives restarts.
- **Acceptance:** Queued events deliver after a simulated worker restart with no user interaction.

### CS-019 — Trakt adapter (device code flow)
- [x] **Depends on:** CS-017 · **Est:** 35
- **Goal:** First real destination, for movies and shows.
- **Files:** `src/backends/trakt.ts`, `src/backends/trakt.test.ts`
- **Do:** Exact flow and payloads are in ARCHITECTURE.md section 3a — implement precisely, do not
  re-derive from Trakt's docs.
  1. `connect()`: `POST https://api.trakt.tv/oauth/device/code` with `{client_id}` from
     `app.config.ts`. Show `user_code` and `verification_url` in the popup. Poll
     `POST /oauth/device/token` with `{code: device_code, client_id, client_secret}` every
     `interval` seconds until success or `expires_in` elapses (~10 minutes); surface expiry as a
     retryable error, not a crash.
  2. Every request carries `Content-Type: application/json`, `trakt-api-version: 2`,
     `trakt-api-key: <client_id>`, and `Authorization: Bearer <access_token>` once connected.
  3. `search(query, 'movie' | 'show')`: `GET /search/movie` or `/search/show?query=<query>`, map
     the top results into `ResolvedMedia`.
  4. `scrobble(event)`: one call, `POST /scrobble/stop` with
     `{progress: 100, movie: {ids: {imdb|tmdb|trakt: ...}}}` for movies, or
     `{progress: 100, episode: {ids: {tvdb|trakt: ...}}}` for episodes. Never call
     `/scrobble/start` or `/scrobble/pause` — the tracker already decided this event is complete.
  5. On 401, refresh once via `POST /oauth/token` with `grant_type: 'refresh_token'`; on a second
     401 mark the backend disconnected per the queue's rules in section 8.
- **Acceptance:** Tests against recorded fixture responses cover happy path, expired token
  refresh, and a 429 with `Retry-After`. Manual: one episode appears in a real Trakt history.

### CS-020 — AniList adapter
- [x] **Depends on:** CS-017 · **Est:** 35
- **Goal:** Anime and manga destination.
- **Files:** `src/backends/anilist.ts`, `src/backends/anilist.test.ts`
- **Do:** AniList has no confidential-client flow and no refresh token — do not implement a code
  exchange or a refresh path, both would be dead code. Exact shapes are in ARCHITECTURE.md
  section 3a.
  1. `connect()`: `browser.identity.launchWebAuthFlow` against
     `https://anilist.co/api/v2/oauth/authorize?client_id=<id>&response_type=token`. The
     redirect URL's fragment (`#access_token=...&expires_in=...`) carries the token directly —
     there is no token endpoint to call. Store the token and compute an expiry timestamp from
     `expires_in` (about 1 year).
  2. Every call is `POST https://graphql.anilist.co` with `{query, variables}` and
     `Authorization: Bearer <token>`.
  3. `search`: the `Page(perPage: 10) { media(search: $q, type: ANIME|MANGA) { id title { romaji
     english } synonyms seasonYear episodes chapters } }` query.
  4. `scrobble(event)`: `SaveMediaListEntry(mediaId, progress)` mutation. If several pending
     events resolve to the same `mediaId` in one drain cycle, send only the highest progress —
     never issue two mutations for the same title in one drain.
  5. On 401, there is nothing to refresh: mark the backend disconnected immediately and prompt
     reconnect, per ARCHITECTURE.md section 11.
- **Acceptance:** Fixture tests cover search, progress update, the "only the highest of several
  pending progresses is sent" collapse, and the no-refresh 401 path. Manual: one episode raises
  the progress of a real AniList entry exactly once.

### CS-021 — Account UI
- [x] **Depends on:** CS-019, CS-020 · **Est:** 18
- **Goal:** Connect, disconnect, and see the state of each service.
- **Files:** `src/entrypoints/options/Accounts.svelte`
- **Do:** One row per backend: connection state, account name, connect and disconnect buttons,
  last successful delivery time. A disconnected-by-error backend shows why.
- **Acceptance:** Connecting, disconnecting, and reconnecting Trakt works without reloading the
  extension; revoking access remotely surfaces as an error state, not as silent failure.

---

## Phase 4 — Resolution

### CS-022 — Title cleanup rules
- [x] **Depends on:** CS-002 · **Est:** 20
- **Goal:** Turn a page title into a searchable query.
- **Files:** `src/core/resolver/clean.ts`, `src/core/resolver/clean.test.ts`
- **Do:** Ordered regex replacement list with sane defaults: strip resolutions, release tags,
  `SxxEyy` markers, "watch online" phrasing, site names, bracketed groups, trailing separators.
  Rules are plain data so the user can edit them later.
- **Reference:** `_ref/pano-scrobbler/composeApp/src/commonMain/kotlin/com/arn/scrobble/db/
  RegexEdit.kt` (the data shape of one rule) and `.../edits/EditScrobbleUtils.kt` (applying an
  ordered list of them) — the feature this ticket ports from Pano's music-title cleanup to video
  and reading titles. `_ref/web-scrobbler/tests/background/regex-edits.test.ts` for the test
  shape: a table of `{input, rule(s), expected}` fixtures, which is exactly this ticket's
  acceptance test structure.
- **Acceptance:** A fixture table of at least 30 real messy titles collected from the sites named
  in RESEARCH.md maps to the expected clean queries.

### CS-023 — Similarity scoring
- [x] **Depends on:** CS-022 · **Est:** 18
- **Goal:** Pick the right candidate and know how sure we are.
- **Files:** `src/core/resolver/score.ts`, `src/core/resolver/score.test.ts`
- **Do:** Dice coefficient over bigrams, evaluated against each candidate's title **and** its
  synonyms and alternative romanizations, with a bonus when the year or episode count matches.
  Roughly 20 lines; no string-similarity dependency.
- **Acceptance:** Known-good pairs score above 0.85 and known-bad pairs below it, including a
  romanization case and a same-title-different-year case.

### CS-024 — Resolver pipeline
- [x] **Depends on:** CS-022, CS-023, CS-019, CS-020 · **Est:** 30
- **Goal:** Assemble cache, alias, cleanup, search, score, decide.
- **Files:** `src/core/resolver/index.ts`, `src/core/resolver/index.test.ts`
- **Do:** The ordered pipeline in ARCHITECTURE.md section 7, first hit wins. Search delegates to
  the first connected backend supporting that `MediaKind`, in `src/backends/index.ts` registry
  order — never all connected backends, never a user setting. Below confidence 0.85 the event is
  stored as `needs-confirmation` and never sent.
- **Acceptance:** A cached title performs zero network calls; a low-confidence title produces no
  delivery and one confirmation record.

### CS-025 — Confirmation UI
- [x] **Depends on:** CS-024, CS-011 · **Est:** 25
- **Goal:** Ask the user once, then never again.
- **Files:** `src/entrypoints/popup/Confirm.svelte`
- **Do:** Show pending low-confidence events with the top candidates and their posters. Choosing
  one writes an alias, resolves the event, and enqueues it. A "not media" option discards the
  event and remembers that decision for that title.
- **Acceptance:** Confirming a title once causes the next occurrence of the same raw title to
  resolve from the alias with no prompt.

### CS-026 — Cleanup rule editor
- [x] **Depends on:** CS-022, CS-012 · **Est:** 20
- **Goal:** Let power users fix their own edge cases, the way Pano Scrobbler does.
- **Files:** `src/entrypoints/options/Rules.svelte`
- **Do:** List, add, reorder, delete rules, with a live preview against a sample title. Invalid
  regexes are caught and shown inline — never thrown into the tracker.
- **Acceptance:** An invalid regex cannot be saved; a user rule takes effect on the next scrobble
  without an extension reload.

---

## Phase 5 — Reading

### CS-027 — Generic reading connector
- [x] **Depends on:** CS-006 · **Est:** 30
- **Goal:** Chapter detection on any reader site, without a per-site module.
- **Files:** `src/connectors/generic-reading.ts`, plus tests and HTML fixtures
- **Do:** Identify the main content column by largest text or image block, track scroll depth
  within it, run the ordered chapter regexes from ARCHITECTURE.md section 4 against the URL, then
  fall back to the page heading. Title from Open Graph or breadcrumb, minus the chapter part.
- **Acceptance:** Fixtures for a long-strip webtoon page, a paginated reader, and a text novel
  chapter all yield the correct title and chapter number.

### CS-028 — Reading scrobble rule
- [x] **Depends on:** CS-027, CS-008 · **Est:** 20
- **Goal:** Decide when a chapter counts as read.
- **Files:** `src/core/tracker.ts` (extend), tests
- **Do:** Scrobble at dwell of at least 30 seconds **and** scroll depth of at least 0.9, or on
  navigation to the next chapter of the same title. Fractional chapters (12.5) must survive the
  whole path from connector to backend.
- **Acceptance:** Scripted heartbeat tests cover fast-scrolling without dwell (no event), slow
  reading to the end (one event), and chapter 12.5 arriving intact.

### CS-029 — Site connectors: MangaDex, Webtoons, Bato.to
- [x] **Depends on:** CS-027 · **Est:** 30
- **Goal:** Fix what the generic reading connector gets wrong on three high-traffic sites.
- **Files:** `src/connectors/mangadex.ts`, `webtoons.ts`, `batoto.ts`, fixtures
- **Do:** Override only the fields the generic connector gets wrong — ideally a few selectors
  each. MangaDex exposes its title id in the URL; capture it as an id, which skips resolution
  entirely for that site.
- **Acceptance:** Saved fixtures parse correctly for each site; each connector is under ~40 lines.

### CS-030 — Site connectors: AsuraScans, Toonily
- [x] **Depends on:** CS-029 · **Est:** 20
- **Goal:** Prove the connector pattern generalises to sites with hostile, ad-heavy markup —
  these two, plus MangaDex/Webtoons/Bato.to from CS-029, match the site list already named in
  RESEARCH.md Part 7's recommended MVP.
- **Files:** `src/connectors/asurascans.ts`, `src/connectors/toonily.ts`, fixtures
- **Do:** Same override-only approach as CS-029. If either site's markup changes between the time
  this ticket is written and executed (expected — RESEARCH.md documents this constantly), capture
  a fresh fixture from the live site first and note the drift in the connector's one-line comment.
  Document in CONTRIBUTING what made them hard, since that becomes the contributor guide.
- **Acceptance:** Both parse from fixtures; each connector under ~40 lines; the connector-authoring
  notes exist in CONTRIBUTING.

### CS-031 — Manga progress via AniList
- [x] **Depends on:** CS-028, CS-020 · **Est:** 15
- **Goal:** Reading events reach a real backend.
- **Files:** `src/backends/anilist.ts` (extend)
- **Do:** Map chapter progress onto `SaveMediaListEntry` for `MANGA`. Never lower a remote
  progress value that is already higher than the local one.
- **Acceptance:** Reading chapter 5 raises AniList progress to 5; re-reading chapter 3 afterwards
  does not lower it.

---

## Phase 6 — Backend breadth

### CS-032 — Generic webhook adapter
- [x] **Depends on:** CS-016 · **Est:** 15
- **Goal:** Support every self-hosted tracker without writing an adapter per tracker.
- **Files:** `src/backends/webhook.ts`, tests
- **Do:** User supplies a URL and optional headers. POST the `ScrobbleEvent` as JSON, including
  its id so the receiver can deduplicate. Document the payload shape in README.
- **Acceptance:** A local test server receives a well-formed payload; a 500 response drives the
  normal backoff path.

### CS-033 — Simkl adapter (public PKCE)
- [x] **Depends on:** CS-017 · **Est:** 25
- **Goal:** Second movie and show destination.
- **Files:** `src/backends/simkl.ts`, tests
- **Do:** Exact flow in ARCHITECTURE.md section 3a.
  1. `connect()`: standard Authorization Code with PKCE, `code_challenge_method=S256`, via
     `browser.identity.launchWebAuthFlow`. No client secret — Simkl explicitly supports public
     clients this way.
  2. Every request carries `Authorization: Bearer <token>` plus query params `client_id`,
     `app-name`, `app-version`.
  3. `search`: Simkl's search endpoint by title and `MediaKind`.
  4. `scrobble(event)`: `POST /sync/history` — **not** `/scrobble/*`, which is for a live
     start/pause/stop session this project does not run. Movies:
     `{movies: [{ids: {...}, watched_at: <ISO timestamp>}]}`. Episodes:
     `{shows: [{ids: {...}, seasons: [{number, episodes: [{number}]}]}]}`.
- **Acceptance:** Fixture-tested search and `/sync/history` add; connects and disconnects from the
  accounts UI; a test asserts `/scrobble/start` is never called.

### CS-034 — MyAnimeList adapter (PKCE, plain method)
- [x] **Depends on:** CS-017 · **Est:** 30
- **Goal:** The most-requested anime and manga destination after AniList.
- **Files:** `src/backends/mal.ts`, tests
- **Do:** Exact flow in ARCHITECTURE.md section 3a.
  1. `connect()`: Authorization Code with PKCE. **`code_challenge_method` must be `plain`** —
     MyAnimeList supports no other method, so `code_challenge` is the `code_verifier` string
     unchanged, with no SHA-256 step. Generate `code_verifier` as 43–128 random URL-safe
     characters. Token endpoint `POST https://myanimelist.net/v1/oauth2/token`. A native-app
     registration needs no client secret; if `app.config.ts` has one for MAL, do not send it.
  2. `scrobble(event)`: `PATCH https://api.myanimelist.net/v2/anime/{id}/my_list_status` with
     `num_watched_episodes=<n>`, or `/v2/manga/{id}/my_list_status` with `num_chapters_read=<n>`.
     Never lower a value already higher than the local one, same rule as CS-031.
  3. `search`: `GET /v2/anime?q=` or `/v2/manga?q=`.
  4. Refresh on 401 via the standard `refresh_token` grant before disconnecting.
- **Acceptance:** Fixture-tested auth exchange (asserting `code_challenge === code_verifier`) and
  progress update; a token refresh path exists; a test asserts no `client_secret` field is ever
  sent from a native-app config.

### CS-035 — Kitsu adapter (password grant)
- [x] **Depends on:** CS-017 · **Est:** 25
- **Goal:** Third anime and manga destination.
- **Files:** `src/backends/kitsu.ts`, tests, `src/entrypoints/options/KitsuConnect.svelte`
- **Do:** Kitsu has no OAuth consent screen for third-party clients; this is the one backend where
  the user's own email and password are typed into the extension's own connect form, exactly as
  documented in ARCHITECTURE.md section 3a.
  1. UI: a small form (email, password, submit) in the options page, not the popup. Label it
     clearly as sending credentials directly to `kitsu.io`, never anywhere else.
  2. `connect(email, password)`: `POST https://kitsu.io/api/oauth/token` with
     `{grant_type: 'password', username: email, password}`. On success store only
     `access_token`/`refresh_token`/`expires_in`; overwrite the local `password` variable
     immediately after the call and never write it to storage or logs.
  3. `scrobble(event)`: `PATCH /edge/library-entries/{id}` JSON:API body
     `{data: {type: 'libraryEntries', id, attributes: {progress: n}}}`.
  4. `search`: `GET /edge/anime?filter[text]=` or `/edge/manga?filter[text]=`.
- **Acceptance:** Fixture-tested search and library-entry progress update; a test asserts the
  password never appears in any object written to `browser.storage` or passed to a logger.

### CS-036 — NeoDB adapter (federated, OOB code)
- [x] **Depends on:** CS-017 · **Est:** 28
- **Goal:** A fully open, federated destination covering every media kind at once.
- **Files:** `src/backends/neodb.ts`, tests, instance-URL field in the accounts UI
- **Do:** Exact flow in ARCHITECTURE.md section 3a.
  1. `connect(instanceUrl)`: default `https://neodb.social`, user-editable. Lazily register the
     app once per instance with `POST {instance}/api/v1/apps`, cache the returned `client_id`/
     `client_secret` under `backends:neodb:{instance}`. Authorize with
     `redirect_uri=urn:ietf:wg:oauth:2.0:oob`; the instance displays a code; the user pastes it
     into the extension's connect form; exchange it at `POST {instance}/oauth/token`.
  2. `search`: `GET {instance}/api/catalog/search?query=` — NeoDB item ids are instance-local, so
     always resolve against the connected instance, never cache an id across instances.
  3. `scrobble(event)`: `POST {instance}/api/me/shelf/mark` with `{item_id, shelf_type: 'complete',
     status}`, mapping all five `MediaKind`s to NeoDB's category types.
- **Acceptance:** Fixture-tested app registration, OOB code exchange, and mark creation against a
  configured instance URL; a test asserts an id from one instance is never sent to another.

### CS-037 — Fan-out correctness pass
- [x] **Depends on:** CS-032 to CS-036 · **Est:** 20
- **Goal:** Prove one event reaching six backends behaves under partial failure.
- **Files:** `src/core/queue.test.ts` (extend)
- **Do:** Simulate: backend A succeeds, B returns 429, C returns 401, D times out. Assert that A
  is never re-sent, B backs off, C disconnects, D retries, and no duplicate is created anywhere.
- **Acceptance:** That test passes and is part of CI.

---

## Phase 7 — Polish and release

### CS-038 — Stats dashboard
- [x] **Depends on:** CS-013 · **Est:** 30
- **Goal:** The Pano Scrobbler charts idea, using local history only.
- **Files:** `src/entrypoints/options/Stats.svelte`
- **Do:** Per-week and per-month counts, top titles, calendar heatmap. Plain SVG rendered from the
  history array — no chart library.
- **Acceptance:** Renders from 5000 seeded events in under 100 ms; contains no network call.

### CS-039 — Firefox build
- [x] **Depends on:** CS-015 · **Est:** 20
- **Goal:** Ship where the privacy-minded audience actually is.
- **Files:** `wxt.config.ts`, CI matrix
- **Do:** Add the `firefox-mv3` target. Fix API divergences behind small helpers — notably
  `browser.storage.session` availability and the `identity` redirect URL differences.
- **Acceptance:** Both zips build in CI; the extension runs in Firefox Developer Edition with the
  same manual smoke test as Chrome.

### CS-040 — Connector authoring guide
- [x] **Depends on:** CS-030 · **Est:** 18
- **Goal:** Let contributors add sites without reading the core.
- **Files:** `docs/CONNECTORS.md`, template file
- **Do:** Explain the `Connector` interface, the selector priority order, the fixture-based test
  workflow, and the rule that a connector returns `null` rather than guessing.
- **Acceptance:** Someone who has never seen the repo can add a connector using only this file
  plus the template.

### CS-041 — Store listings and privacy policy
- [x] **Depends on:** CS-039 · **Est:** 22
- **Goal:** Submission-ready assets for the Chrome Web Store and AMO.
- **Files:** `store/`, `PRIVACY.md`
- **Do:** Icons, screenshots, descriptions, and a privacy policy that states plainly that no data
  leaves the browser except to services the user connected. Justify every requested permission in
  the words the reviewers expect.
- **Acceptance:** Both submission checklists pass a self-review with no missing field.

### CS-042 — Release v1.0
- [x] **Depends on:** CS-038 to CS-041 · **Est:** 15
- **Goal:** Ship it.
- **Do:** Full manual smoke test — one video site, one reading site, two backends, offline and
  back online. Tag `v1.0.0`, publish to both stores, write the announcement.
- **Acceptance:** Published on both stores; the release notes list every supported site and
  backend.

---

## Phase 8 — Optional, only after v1.0 and only if asked

### CS-043 — LLM tie-breaker for low-confidence titles
- [x] **Depends on:** CS-024 · **Est:** 25
- **Status:** Done. `src/core/resolver/llm.ts` ranks only the candidates a connected service's
  search already returned, over the user's own OpenAI-compatible endpoint, and caps its pick at
  `LLM_CONFIDENCE_CAP = 0.84` — below the resolver's 0.85 bar — so the pick arrives as a suggestion
  in the confirmation picker (`Confirm.svelte` shows it) and never as a delivery. Off by default:
  with no `settings.llm` configuration `rankCandidate` returns before any fetch, which
  `src/core/resolver/llm.test.ts` asserts by recording zero request bodies. The request carries the
  cleaned title and the numbered candidate titles and nothing else; a test fails if the body
  contains `http`. Garbage answers (no integer, out of range, empty, non-2xx, a thrown network
  error) all fall back to the ordinary confirmation record. The options page gains an "AI match"
  tab that writes `settings.llm`; no request is made unless the user enables it there.
- **Goal:** Improve resolution on genuinely ambiguous titles without ever depending on a model.
- **Files:** `src/core/resolver/llm.ts`, options UI toggle
- **Do:** Off by default. The user supplies an OpenAI-compatible base URL, key, and model — Ox
  Alpha via OpenRouter (`stealth/ox-alpha`, base URL `https://openrouter.ai/api/v1`) is the
  documented reference configuration. The model only ranks candidates already returned by search;
  it never invents an id. Cap the result at `confidence: 0.84` so it still asks the user once.
  Send only the cleaned title and candidate list — never the URL, never browsing history.
- **Acceptance:** With the feature off, zero requests are made. With it on and the endpoint
  returning garbage, resolution falls back to the confirmation queue rather than failing.

### CS-044 — Web novel and fanfiction connectors
- [x] **Depends on:** CS-027 · **Est:** 25
- **Status:** Done via CS-055 (Royal Road) and CS-056 (Archive of Our Own), which is what this
  ticket asked for; both are registered in `src/connectors/index.ts`, reachable through the shipped
  registry, and fixture-tested (`royal-road.test.ts`, `ao3.test.ts`, fixtures under
  `test/fixtures/`). CS-069 added the two fields they were missing: a real `progress` (scroll depth,
  without which the reading rule could never fire) and a chapter number taken from the page rather
  than from the URL's chapter *id*.
- **Goal:** Cover content types RESEARCH.md shows nobody covers.
- **Acceptance:** Met. Royal Road and Archive of Our Own chapters track correctly from fixtures.

### CS-045 — Community connector repository
- [x] **Depends on:** CS-040 · **Est:** 30
- **Goal:** Ship connectors without shipping an extension update.
- **Do:** Signed JSON connector definitions fetched from a repository the user opts into. Data
  only — no remote code execution, which the store policies forbid anyway.
- **Acceptance:** A connector added to the repository works after a refresh, with no new build.

### CS-052 — Enhanced browser video connector for movie/video sites
- [x] **Depends on:** CS-046 · **Est:** 25
- **Goal:** Improve the generic video connector's movie detection accuracy for complex SPAs (Netflix, Prime Video, Disney+, Max, Tubi, Pluto TV, Plex) using JSON-LD, OpenGraph, and data-attribute patterns.
- **Files:** `src/connectors/generic-video.ts`, fixtures in `src/connectors/fixtures/`
- **Do:** Add fixture-based tests; extend selectors; add ponytail markers.
- **Reference:** `_ref/web-scrobbler/src/connectors/`
- **Acceptance:** `pnpm test` passes; handles 3+ SPA sites; no unmarked shortcuts.

### CS-053 — Enhanced manga/webtoon CMS template connectors
- [x] **Depends on:** CS-050 · **Est:** 25
- **Goal:** Extend Madara/MangaStream connectors with Genkan and MangaBooth variants; improve fractional chapter parsing.
- **Files:** `src/connectors/madara.ts`, `src/connectors/mangastream.ts`, `src/core/cms-templates.ts`
- **Do:** Add Genkan template; document patterns; add fixtures; fix any remaining `parseInt`.
- **Reference:** `_ref/pano-scrobbler/` (chapter regex patterns)
- **Acceptance:** Fixtures pass; docs updated; no unmarked shortcuts.

### CS-054 — General book site connector template (Goodreads, BookBub)
- [x] **Depends on:** CS-002 · **Est:** 20
- **Status:** Done (CS-070). `src/core/book-templates.ts` holds the template list as data
  (Goodreads, The StoryGraph, BookBub, Open Library, Hardcover, LibraryThing) plus the pure parsers
  for schema.org `Book` JSON-LD (including `@graph` and array `@type`), `og:type=books.book`,
  `og:title` and the author meta tags. `book-template.ts` is a template connector with
  `matches: []`, reached by a new document probe (`DOCUMENT_TEMPLATES` in the registry) because a
  book page announces itself in its metadata rather than in a domain or a page global — the same
  rule CS-061 set for the theme connectors. Fixtures: `goodreads-book.html` (JSON-LD) and
  `storygraph-book.html` (Open Graph only). Its two "ponytail" placeholders are gone; the only
  shortcut left is the static template list, marked with its upgrade path.
- **Goal:** Provide a template-based connector for general book tracking sites, similar to CMS templates (madara/dooplay) but targeting book metadata (title, author, ISBN, page/position).
- **Files:** `src/connectors/book-template.ts`, `src/core/book-templates.ts`, fixtures
- **Do:** Define `BookTemplateConfig` interface; implement connector that reads `document.title`, OpenGraph (`og:book`), JSON-LD (`Book` schema), and author/title meta tags; allow community domain list; add `// ponytail:` markers for any shortcuts.
- **Reference:** `_ref/pano-scrobbler/composeApp/src/commonMain/kotlin/com/arn/scrobble/charts/` (book stats patterns), `docs/ARCHITECTURE.md` section 4 (selector priority).
- **Acceptance:** Template parses correctly from 2+ fixture HTML files; `docs/CONNECTORS.md` updated with book template section; no unmarked shortcuts.

### CS-055 — Web novel connector (Royal Road, similar platforms)
- [x] **Depends on:** CS-054 · **Est:** 25
- **Status:** Done. The stub is replaced by `readRoyalRoadState` plus scroll-depth progress (CS-069).
  The important fix is the chapter number: Royal Road chapter URLs end in the chapter's *database
  id* (`/fiction/12345/slug/chapter/1399402/the-deep`), and the previous connector reported that id
  as the chapter number, so a reader's progress jumped to seven figures. The number now comes from
  the page heading, with the title text as fallback and the URL never consulted. Fixture:
  `test/fixtures/royalroad-chapter.html`.
- **Goal:** Track web novel reading progress from common CMS templates (Royal Road, similar novel platforms) using chapter number extraction from URL/path and scroll-depth progress.
- **Files:** `src/connectors/royal-road.ts`, fixtures, `docs/CONNECTORS.md`
- **Do:** Implement connector matching `*://*.royalroad.com/*` and similar patterns; parse `chapter` from URL segments; use `readReadingState` for scroll depth; add `// ponytail:` markers; add fixtures.
- **Reference:** `_ref/pano-scrobbler/` (reading progress patterns), `docs/ARCHITECTURE.md` section 5 (reading rules), `src/connectors/generic-reading.ts`.
- **Acceptance:** Fixture parses correctly; connector handles chapter progress; test passes.

### CS-057 — UI/UX overhaul: design tokens, tabbed options, richer popup
- [x] **Depends on:** CS-041 · **Est:** 28
- **Goal:** Make the extension legible to a first-time user: one visual system shared by every
  surface, a navigable options page, and a popup that answers "is it working?" without a click.
- **Files:** `src/ui/theme.css`, `src/ui/format.ts`, `src/ui/navigation.ts`,
  `src/ui/connector-groups.ts`, `src/entrypoints/popup/App.svelte`, `src/entrypoints/popup/Confirm.svelte`,
  `src/entrypoints/options/App.svelte`, `src/entrypoints/options/{Sites,History,Accounts,Rules,Stats,Backup}.svelte`
- **Do:** One token file imported by both entrypoints (light and dark via `prefers-color-scheme`),
  pure formatting helpers shared by both surfaces, a hash-routed tab bar on the options page, and
  the stats page actually mounted. The popup gains queue health, a sync-now action, relative
  timestamps, and permission-denied feedback instead of a silently-unchanged toggle.
- **Acceptance:** Popup and options render in light and dark; every options section is reachable
  by URL hash and survives a reload; `pnpm lint && pnpm test && pnpm build` clean; the queue and
  confirmation states are visible in the popup.

### CS-056 — Fanfiction/book connector (Archive of Our Own)
- [x] **Depends on:** CS-054 · **Est:** 20
- **Status:** Done. `readAo3State` reads the work title (Open Graph), the author byline
  (`a[rel="author"]`) into `MediaState.creator`, the chapter number from AO3's own chapter heading
  (`#chapters .chapter .heading`), and scroll depth as progress. The URL's chapter *id* is dropped
  rather than reported as a number, the same bug CS-055 fixed. Returns `kind: 'novel'` as the
  acceptance asks. Fixture: `test/fixtures/ao3-work.html`; the ordered heading selectors carry a
  `// ponytail:` marker for the "entire work" view (every chapter on one page is read as the
  first).
- **Goal:** Track fanfiction/book reading from AO3-style pages using work/chapter metadata from page title, meta tags, and standard HTML structure.
- **Files:** `src/connectors/ao3.ts`, fixtures, `docs/CONNECTORS.md`
- **Do:** Define `matches` patterns; extract title/author/chapter from DOM; implement `read()`; add fixtures; document in `docs/CONNECTORS.md`.
- **Reference:** `docs/ARCHITECTURE.md` section 4 (selector priority: JSON-LD → OG → visible text).
- **Acceptance:** Fixture parses correctly; connector returns `MediaState` with `kind: 'novel'`; test passes.

---

## Discovered later

Append new tickets here as they are found. Keep the same shape: depends on, estimate, goal,
files, do, acceptance.

### CS-058 — Component tests for the Svelte surfaces
- [x] **Depends on:** CS-057 · **Est:** 25
- **Goal:** The popup and options pages have no automated coverage at all: `vitest.config.ts`
  only collects `src/**/*.test.ts`, and no DOM test environment or Svelte plugin is configured,
  so every view regression is caught by hand or not at all.
- **Files:** `vitest.config.ts`, `src/entrypoints/popup/PopupView.svelte`,
  `src/entrypoints/popup/PopupView.test.ts`
- **Do:** Split each surface into a presentational view that takes its data as props and a thin
  container that fetches it, then render the view through `render()` from `svelte/server` behind a
  small vitest plugin that compiles `.svelte` with the installed `svelte/compiler`. Cover the
  popup's three states: playing, nothing playing, and permission-denied on the site toggle. Both
  `svelte/compiler` and `svelte/server` ship with the installed `svelte`, so this needs no new
  dependency and no DOM environment; a client-side renderer (jsdom or happy-dom plus a testing
  library) is the fallback only if markup assertions turn out to be too coarse.
- **Acceptance:** Met. `vitest.config.ts` compiles `.svelte` with `svelte/compiler` for
  `svelte/server`'s `render()`, `src/entrypoints/popup/PopupView.test.ts` renders fourteen cases
  through `PopupView`'s props, and deleting the now-playing branch fails one of them. No entry
  was added to `package.json`.

### CS-062 — One PKCE implementation instead of one per backend
- [x] **Depends on:** CS-060 · **Est:** 15
- **Goal:** `mal.ts` and `simkl.ts` each carried their own `base64url` and `generateCodeVerifier`,
  and the two copies had already drifted: Simkl's produced one 6-bit character per input byte,
  which is not base64, so the S256 challenge it sent could never be recomputed from the verifier.
  CS-060 replaced both with `btoa` and fixed Simkl, but left the duplication that allowed the
  drift.
- **Files:** `src/core/pkce.ts` (new), `src/core/pkce.test.ts` (new), `src/backends/mal.ts`,
  `src/backends/simkl.ts`
- **Do:** Done. `src/core/pkce.ts` exports `base64url`, `generateCodeVerifier`,
  `codeChallengeS256` and `randomState`; both backends import from it and their copies are gone.
  `generateCodeVerifier` is synchronous now, because it never had anything to await and the promise
  only obscured that. `anilist.ts` was listed here but had nothing to move: its flow is an implicit
  grant with no PKCE step at all.
- **Reference:** RFC 7636 appendix B for the known-answer vector.
- **Acceptance:** Met, except the `pnpm check` clause, which is CS-060's remaining work. Nine tests
  in `src/core/pkce.test.ts` cover padding removal, the URL-safe alphabet, empty and 32-byte
  input, verifier length and uniqueness, challenge determinism, `randomState` uniqueness, and the
  RFC 7636 vector itself: verifier `dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk` must produce
  challenge `E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM`. That vector is the reason a third drift
  cannot pass. No backend has its own copy of any of it (`grep` finds none), and the only remaining
  `crypto.subtle.digest` is `src/core/id.ts`, which is the event-id digest, not PKCE.

### CS-046 — Site connectors: Popular movie and streaming sites
- [x] **Depends on:** CS-007 · **Est:** 35
- **Goal:** Add specific connectors for high-traffic movie and anime streaming sites (e.g., Netflix, Crunchyroll, Amazon Prime).
- **Files:** `src/connectors/netflix.ts`, `src/connectors/crunchyroll.ts`, fixtures
- **Do:** Override the generic video connector for popular streaming services where custom DOM scraping is needed to get the exact title, episode number, or season.
- **Reference:** `_ref/web-scrobbler/src/connectors/netflix.ts`, `_ref/web-scrobbler/src/connectors/youtube.ts`, `_ref/web-scrobbler/src/connectors/primevideo.ts` for DOM scraping patterns on complex SPAs. Target sites include: Netflix, Prime Video, Disney+, Max, Tubi, Pluto TV, and Plex.
- **Acceptance:** Saved fixtures parse correctly for each site; each connector is under ~40 lines.

### CS-047 — Code security and performance audit
- [x] **Depends on:** CS-037 · **Est:** 25
- **Goal:** Conduct a comprehensive audit of the codebase for security vulnerabilities, memory leaks, and performance bottlenecks.
- **Files:** `docs/AUDIT.md`, `src/`
- **Do:** Review extension permissions, storage handling, and background script lifecycle. Ensure no PII or sensitive data is leaked or mishandled. Fix identified issues.
- **Reference:** `_ref/web-scrobbler/.github/workflows/codeql-analysis.yml`, `_ref/web-scrobbler/src/core/storage/` for MV3 storage patterns, `_ref/pano-scrobbler/composeApp/src/commonMain/kotlin/com/arn/scrobble/db/` for local-only boundary models.
- **Acceptance:** `docs/AUDIT.md` is populated with findings; any critical or high-severity issues are fixed; tests pass.

### CS-049 — Dynamic connectors for top 50 streaming and unofficial domains
- [x] **Depends on:** CS-045 · **Est:** 35
- **Goal:** Support dynamic domains for the top 50 video streaming sites, including community-driven or frequently changing "piracy" domains.
- **Files:** `src/connectors/dynamic.ts`, `src/core/player-templates.ts`
- **Do:** Research and implement template-based detection for standard web players (e.g., JWPlayer, Vidcloud) and standard SEO metadata (JSON-LD, OpenGraph) used by top unofficial movie sites. Allow the connector to run on a community-maintained list of domains rather than hardcoding them, similar to MALSync's approach. Optionally support resolving standard IMDb/TMDB IDs if exposed in the DOM.
- **Reference:** `_ref/web-scrobbler/src/connectors/` (to see how they handle generic HTML5 vs specific templates) and research on dynamic domain indexers for top unofficial sites.
- **Acceptance:** The extension successfully scrobbles from at least 5 different top unofficial sites using a unified player-template connector without hardcoding their current active domains in the extension core.

### CS-050 — Dynamic connectors for pirated manga/webtoon CMS platforms
- [x] **Depends on:** CS-045 · **Est:** 30
- **Goal:** Support hundreds of frequently changing manga/webtoon domains by targeting their underlying CMS templates (e.g., Madara, MangaStream, Genkan).
- **Files:** src/connectors/madara.ts, src/connectors/mangastream.ts, src/core/cms-templates.ts
- **Do:** Research how popular manga WordPress themes (like Madara by MangaBooth) expose series IDs and chapter numbers in the DOM (e.g., global JS objects like wp_manga, chapter_id, or specific meta tags). Write unified connectors that parse metadata from these templates rather than specific domains. Apply these connectors to a dynamic, community-maintained list of URLs to handle domain hopping.
- **Reference:** _ref/pano-scrobbler/ (for generic chapter regexes) and open-source manga scraper repos (like Tachiyomi/Mihon extensions) to see how they dynamically resolve IDs for Madara/MangaStream templates.
- **Acceptance:** The Madara connector successfully parses series title and chapter number from at least 5 different manga sites running the Madara theme without hardcoding their domains.

### CS-051 — Dynamic connectors for pirated movies/series CMS platforms
- [x] **Depends on:** CS-045 · **Est:** 30
- **Goal:** Support hundreds of frequently changing movie/series streaming domains by targeting their underlying CMS templates (e.g., DooPlay, PsyPlay).
- **Files:** src/connectors/dooplay.ts, src/connectors/psyplay.ts, src/core/cms-templates.ts
- **Do:** Research how popular streaming WordPress themes (like DooPlay and PsyPlay) dynamically expose movie/show IDs (like TMDb/IMDb IDs), titles, season, and episode numbers in the DOM (e.g., global JS objects, standard JSON-LD, or data-attributes on the player). Write unified connectors that parse this metadata from the template structure rather than hardcoded domains. Apply these to a dynamic list of URLs to handle domain hopping.
- **Reference:** _ref/web-scrobbler/src/connectors/ for template abstraction patterns, and open-source scraper repositories (like Cloudstream extensions) to see how they resolve IDs for DooPlay/PsyPlay.
- **Acceptance:** The DooPlay connector successfully parses the series title, season, and episode number (or movie title) from at least 5 different streaming sites running the DooPlay theme without hardcoding their domains.

### CS-059 — Register the connectors that are never loaded
- [x] **Depends on:** CS-058 · **Est:** 25
- **Goal:** Eight connector modules in `src/connectors/` are never imported by
  `src/connectors/index.ts`, so `pickConnector` cannot return them and they are dead code in the
  bundle: `ao3`, `royal-road`, `dynamic`, `madara`, `mangastream`, `dooplay`, `psyplay`, and
  `book-template`. Two of them are finished and would work the moment they are listed (`ao3`,
  `royal-road`), `dynamic` carries the top-100 domain list, and the other four declare
  `matches: []` because they target a CMS template rather than a domain. Every one of those
  tickets (CS-049, CS-050, CS-051, CS-054, CS-056) is checked off, which is exactly how the gap
  went unnoticed: writing a connector and loading a connector were never the same task, and no
  test could tell the difference.
- **Files:** `src/connectors/index.ts`, `src/connectors/index.test.ts`, `src/connectors/ao3.ts`
- **Do:** Done. `ao3`, `royal-road` and `dynamic` are registered, `dynamic` last, and `ao3`'s
  twice-listed pattern is down to one. `dynamic` needed one more change to be registrable at all:
  registration is what retires the generic video connector on every domain it claims, and it
  previously reported `progress: 0` on every beat, which the tracker reads as "nothing is
  playing" — so registering it as it stood would have silenced video scrobbling on all ~275 of
  its domains. It now reads the page's player first and falls back to identity-only metadata.
  The template connectors are deliberately **not** registered: an entry with `matches: []` can
  never be selected, so it would only look like coverage. That detection path is CS-061.
- **Reference:** `src/connectors/index.test.ts` for the registry-level test shape,
  `docs/CONNECTORS.md` section 3 for what a connector author is required to do.
- **Acceptance:** Met. The "connector registry" tests fail if any module in `src/connectors/` is
  unaccounted for, if `dynamic` is not last, if a pattern is listed twice, or if two specific
  connectors share one; `pickConnector` resolves `royal-road`, `ao3` and `dynamic` (and still
  prefers `netflix` over `dynamic` for a Netflix URL) through the shipped registry.

### CS-061 — Detect CMS-template pages without a domain list
- [x] **Depends on:** CS-059 · **Est:** 30
- **Goal:** `madara`, `mangastream`, `dooplay`, `psyplay` and `book-template` ship `matches: []`
  by design, since the sites running those themes hop domains constantly. Nothing can select them,
  so CS-050 and CS-051 are checked off against connectors that never run.
- **Files:** `src/connectors/index.ts`, `src/connectors/{madara,mangastream,dooplay,psyplay}.ts`,
  `src/core/cms-templates.ts`
- **Do:** Done. The probe is the theme's own global object, not its markup: `isMadaraTheme`
  (`wp_manga`), `isDooPlayTheme` (`doo_media` / `doo_player` / `doo_doclub`) and `isPsyPlayTheme`
  (`psy_media` / `psy_player` / `psy_data`), each listed in `THEME_TEMPLATES` and probed by
  `pickConnector` after pattern matching and before the generic fallbacks. `pickConnector` takes the
  page's globals as a fourth argument so the probe is testable without a browser, and
  `scrobbler.content.ts` passes `window`. Each connector's `read()` calls the same predicate first
  and returns `null` without it, so the generic fallbacks keep the pages these themes do not own.
  Markup markers (`.wp-manga` and friends) were deliberately not used: none of them are verifiable
  from this repository, and a selector guessed from a theme's conventions would claim an unrelated
  page while looking correct.
- **Two connectors are excluded, for reasons rather than laziness.** `mangastream`'s `read()` is
  `readReadingState` with the kind overridden, so a MangaStream page already resolves through
  `generic-reading` and the connector adds nothing; if its own markup marker is ever verified, it
  belongs in the probe then. `book-template` is a placeholder that only ever returns `null`.
- **Reference:** `_ref/pano-scrobbler/` for the chapter regexes, `docs/CONNECTORS.md` section 3.
- **Acceptance:** Met. `src/connectors/theme-detection.test.ts` asserts, per template, that its
  own global is detected, that an unrelated page (including one carrying `window`, `document` and
  `jQuery`) is not, and that the three themes do not recognise each other's globals;
  `pickConnector` returns `madara` for a marked page and `generic-reading` for the same page
  unmarked, `netflix` still wins over a theme global, and a page with no theme, no player and no
  reader shape still returns `null`. Bundle cost: +8.8 kB, which is the three modules finally being
  reachable.


### CS-060 — Make `pnpm check` clean, then make it a gate
- [x] **Depends on:** CS-058 · **Est:** 30
- **Status:** Done. 244 errors in 52 files, down to 0 errors and 0 warnings. `pnpm check` is a gate
  now (AGENTS.md section 4, CONTRIBUTING.md "Local checks"). The pass earned its keep on the bugs
  it found rather than the diagnostics it removed:
  - Fifteen connectors declared `async read()`, and the heartbeat host calls `read()` without
    awaiting, so each was sending a `Promise` into the tracker where a `MediaState` belongs and the
    page silently stopped scrobbling. All fifteen are synchronous now.
  - Simkl's `base64url` emitted one 6-bit character per input byte, so its S256 PKCE challenge
    could never be recomputed from the verifier and every token exchange would have failed. CS-062
    then moved both copies into `src/core/pkce.ts`.
  - `wxt.config.ts` set `targets: ['firefox-mv3']`, which is not a config key and was silently
    ignored, so the file implied a target that MV3 selection was not actually coming from.
  - `Backup.svelte` read `backup.history`, which `BackupFile` has never had, so the options page
    reported zero exported scrobbles whatever the export contained.
  - The AniList, Simkl and MAL connect flows turned a cancelled window into a `TypeError` from
    `new URL`, because `launchWebAuthFlow` resolves with `undefined` when the user closes it. They
    say the user cancelled now.
- **Goal:** `pnpm check` (`svelte-check`) reported 244 errors across 52 files, so the Svelte
  compiler's view of this project was never verified. Most of the errors were test files indexing
  arrays that TypeScript types as possibly undefined, plus `window as any` casts around CMS
  globals in the connectors, but the views were unchecked too, which is the half that matters: a
  prop renamed in one component and not the other compiles and ships today.
- **Files:** `src/**/*.svelte`, `src/**/*.test.ts`, `CONTRIBUTING.md`, `AGENTS.md`
- **Do:** Work down from the errors that hide real mistakes. Fix the test files first, since a
  test that cannot type-check is usually a test asserting the wrong branch. Then the connector
  globals, by declaring the shapes that are actually read instead of casting `window` to `any`.
  Then the views: type every prop, and give the presentational components from CS-058 an explicit
  props interface. Any suppression left standing needs a comment saying why.
- **Reference:** `docs/AUDIT.md` for the existing audit's use of the same clearing pass.
- **Acceptance:** Met. `pnpm check` reports 0 errors and 0 warnings; it is in the definition of
  done in AGENTS.md section 4 and in the local checks in CONTRIBUTING.md. No suppression was added:
  every `as any` remaining in `src/` is a pre-existing `window as any` CMS-global read or the
  `chapterId` field, and each carries the comment the acceptance clause asks for. Two of the
  test-file fixes were the compiler catching a wrong assertion rather than noise, which is the case
  for the whole exercise: `rules-editor.test.ts` called `saveRule` with a `CleanRule` (a compiled
  `RegExp`) where `RuleInput` (a regex source string) is the contract, and `site-connectors.test.ts`
  asserted a `chapterId` property `MediaState` does not declare. The first was fixed by using the
  real API, the second by making the assertion admit the cast, since declaring the field is a
  contract change and is CS-063.

### CS-063 — Give `MediaState` a `chapterId`, or stop pretending it has one
- [x] **Depends on:** CS-060 · **Est:** 10
- **Status:** Done. The field is gone, not declared. Three findings in that order:
  1. Its value duplicates `state.chapter`. `readReadingState` runs `parseChapter(url)` before it
     reads any markup, so `/chapter/12.5/` and `/chapter/15/` already produce `chapter: 12.5` and
     `chapter: 15` — the assertions two tests above the one CS-060 flagged.
  2. Nothing reads it. `grep chapterId` reaches only the three connectors and the one test that
     asserted it: not `src/core/`, not `src/entrypoints/`, not `src/backends/`.
  3. The comment's reason, "skip resolution", has no implementation. `resolveEvent` is
     cache → alias → cleanup → search in `src/core/resolver/index.ts`, taken unconditionally. A
     documented shortcut that does not exist is a worse bug than an unused field, because the next
     reader believes it.
- **Goal:** Three reading connectors (`asurascans`, `mangadex`, `toonily`) write a `chapterId`
  property onto the `MediaState` they return, with `(state as any).chapterId = chapterId`.
  `MediaState` does not declare that field, so the cast is the only thing keeping it alive, nothing
  downstream reads it, and CS-060's `site-connectors.test.ts` had to cast through `unknown` to
  assert on it.
- **Files:** `src/connectors/{asurascans,mangadex,toonily}.ts`,
  `src/connectors/site-connectors.test.ts`
- **Do:** Done. All six assignments and the three private `extract*ChapterId` functions they alone
  used are deleted, `src/types.ts` unchanged. `site-connectors.test.ts` now carries the guard
  instead: `MEDIA_STATE_KEYS` lists the declared `MediaState` fields under
  `as const satisfies readonly (keyof MediaState)[]`, and `undeclaredKeys(state)` returns any
  property outside that list. It was written first and failed with `expected [ 'chapterId' ] to
  deeply equal []` on all three connectors, which is the proof it guards this regression rather
  than merely accompanies the change. Re-adding the field, or any other undeclared one, fails it.
- **Reference:** `docs/ARCHITECTURE.md` section 4 on how a reading connector's chapter reaches the
  resolver.
- **Acceptance:** Met. No `(state as any)` remains in `src/connectors/`, and the field is gone
  rather than declared, since a declared field would need a reader and a test proving the resolver
  uses it and neither exists. Bundle: 204.22 kB → 203.33 kB.

### CS-064 — Declare the CMS globals the theme connectors read
- [x] **Depends on:** CS-061 · **Est:** 10
- **Status:** Done. `src/connectors/cms-globals.ts` declares `MadaraGlobal` and `CmsMedia` as the
  shapes those connectors actually read, plus `pageGlobals()` and `cmsGlobal<T>(name)` for the one
  crossing from a typed extension into untyped page script. All eight casts are gone; the three
  `is*Theme(window as unknown as Record<string, unknown>)` calls now go through `pageGlobals()`
  too. `pageGlobals()` reads `globalThis.window` and returns `{}` without one, because a
  ReferenceError inside `read()` would kill the heartbeat instead of falling back to the DOM.
  The connector-registry test needed a `SUPPORT` category for the new helper, since it had been
  asserting that every `.ts` file in `src/connectors/` is a selectable connector.
- **Goal:** `madara.ts`, `dooplay.ts` and `psyplay.ts` read their theme's global objects through
  `(window as any)?.wp_manga` and friends — eight casts across three files. They carry the comment the
  CS-060 acceptance clause requires, so nothing is hidden, but `as any` skips the null check the
  optional chaining already expresses: a typo in the property name is invisible until the theme's
  page itself fails to match, and `pnpm check` proves nothing about those nine lines.
- **Files:** `src/connectors/{madara,dooplay,psyplay}.ts`
- **Do:** Declare the shape actually read, once per theme, and index the window against it.
  `src/connectors/index.ts` already takes the page's globals as `Record<string, unknown>` for
  CS-061's `THEME_TEMPLATES` probe, so the same objects can be typed there rather than re-asserted
  per file. Keep each cast out of the read path; a `declare global` or a narrow
  `Readonly<{ wp_manga?: ... }>` both work.
- **Reference:** `src/connectors/index.ts` for how the globals already arrive typed.
- **Acceptance:** `grep -rn 'as any' src/connectors/` returns nothing; `pnpm check` still reports 0
  errors and 0 warnings; `src/connectors/theme-detection.test.ts` still passes for all three
  templates.

### CS-065 — UI defects: leaked storage listeners, unreachable controls, missing focus ring
- [x] **Depends on:** CS-057 · **Est:** 25
- **Status:** Done. `onLocalChange` in `src/core/storage.ts` owns the area check and the
  unsubscribe; the four call sites return it from a synchronous `onMount`, so Svelte removes the
  listener on unmount. Verified: `grep storage.onChanged src/entrypoints/` returns nothing, the
  built CSS carries `a:focus-visible` and `:has(input:focus-visible)` and no longer contains
  `display:none`, and `storage.test.ts` drives `emitChange('sync' | 'local')` through a mocked
  `browser.storage.onChanged`, ending with the subscriber count at zero. The three CSS changes
  are verified against the bundle rather than by a test, because the SSR render harness does not
  emit styles.
- **Goal:** Four defects found by reading the views, none of them cosmetic:
  1. `Sites.svelte`, `History.svelte`, `Stats.svelte` and `popup/App.svelte` each call
     `browser.storage.onChanged.addListener` inside an `async` `onMount`. Svelte only honours a
     synchronous return value as cleanup, so nothing is ever removed. On the options page the tab
     switcher unmounts and remounts these components on every visit, so the tenth visit to Sites
     runs ten `listGrantedSites()` calls per storage write. `popup/App.svelte` also skips the
     `area === 'local'` check the other three have.
  2. `Backup.svelte` hides its file input with `display: none`, which removes it from the tab
     order: "Import a backup file" cannot be reached without a pointer.
  3. `theme.css` gives `button`, `input`, `select`, `textarea` and `summary` a `:focus-visible`
     ring but not `a`, and the options tab bar is nothing but `<a>` elements. Keyboard navigation
     through the only navigation in the product is invisible.
  4. `.badge.ok` is the one state colour with no soft background of its own, so it borrows
     `--accent-soft` (indigo) and changes hue whenever the accent does. warn and danger each have
     their own `*-soft` token.
- **Files:** `src/core/storage.ts`, `src/core/storage.test.ts`, `src/entrypoints/options/{Sites,History,Stats,Backup}.svelte`,
  `src/entrypoints/popup/App.svelte`, `src/ui/theme.css`
- **Do:** Add `onLocalChange(handler): () => void` to `src/core/storage.ts` so the area check and
  the unsubscribe live in one place, and make each `onMount` synchronous so it can return that
  unsubscribe. Make the file input overlay its label at `opacity: 0` instead of `display: none`,
  with `:has(input:focus-visible)` on the label for the ring. Add `a:focus-visible` to the existing
  ring and a `--ok-soft` token to both palettes.
- **Reference:** `src/core/storage.ts` for the existing wrapper shape.
- **Acceptance:** `src/core/storage.test.ts` covers `onLocalChange` firing for `local` only and
  calling nothing after unsubscribe, with the subscriber count reaching zero; no
  `browser.storage.onChanged.addListener` remains in `src/entrypoints/`; `pnpm lint && pnpm check &&
  pnpm test && pnpm build` all clean.

### CS-066 — Deliver the queue from the heartbeat
- [x] **Depends on:** CS-024, CS-037 · **Est:** 30
- **Status:** Done. Nothing in production called `resolveEvent` or `enqueue`, so the whole delivery
  pipeline was disconnected: every heartbeat produced a `history` entry with `status: 'pending'`
  and the queue stayed empty forever, which meant no connected account ever received anything and
  the popup's "sync now" drained nothing. `handleHeartbeat` now runs tracker → resolver → record:
  a resolved event is appended to `history` and to the durable `queue` with `status: 'queued'`, a
  low-confidence event is held as `needs-confirmation`, and an unresolvable one stays a local log
  entry. `background.ts` drains immediately after queueing instead of waiting up to five minutes
  for the alarm. Header `Retry-After` parsing and the `drain` history write are CS-068/CS-072.
- **Files:** `src/core/messages.ts`, `src/core/messages.test.ts`, `src/entrypoints/background.ts`,
  `src/core/resolver/index.ts`, `src/types.ts`
- **Do:** Done, including one contract change: `Backend.needsResolution` (optional, default true,
  `false` only on the webhook) so the resolver never asks a delivery-only destination to search and
  a webhook-only user's events are still sent instead of being held for confirmation they could
  never answer.
- **Acceptance:** `src/core/messages.test.ts` covers the four outcomes (queued with a resolved
  title, local-only with no backend, needs-confirmation on a low score, dropped for a "not media"
  title) plus the webhook-only delivery path.

### CS-067 — The CS-009 digest was never wired
- [x] **Depends on:** CS-009, CS-066 · **Est:** 10
- **Status:** Done. `src/core/id.ts` shipped, tested, and was imported by nothing: the tracker
  stamped `ScrobbleEvent.id` with a plain `|`-joined string under a `ponytail` marker promising
  CS-009 would replace it. The tracker now stamps `scrobbleEventId(...)` — a SHA-256 digest — for
  every event, and the tracker test asserts the digest rather than the old literal. The identity is
  the captured page title, not the resolved one: the tracker stamps before the resolver runs, and
  hashing the captured title is what keeps two genuinely different pages as two events while
  collapsing a retry or a double trigger. ARCHITECTURE.md section 6 was corrected to say so.
- **Files:** `src/core/tracker.ts`, `src/core/tracker.test.ts`, `docs/ARCHITECTURE.md`

### CS-068 — History is bounded, and its delivery state is real
- [x] **Depends on:** CS-017, CS-066 · **Est:** 15
- **Status:** Done. Three defects in one area: (1) `history` had no cap although ARCHITECTURE.md
  section 9 caps it at 5000, so it grew without limit; `appendHistory`/`capHistory` in
  `src/core/history.ts` now own that and every writer uses them. (2) `drain` left a delivered
  event's history copy at `status: 'queued'` forever, so the UI never said "Sent"; it now writes
  `sent` (and `failed` with the error) back to the matching history entry. (3) the queue's 429
  branch could schedule a retry sooner than the regular backoff ladder; it now takes the larger of
  the two, which is what ARCHITECTURE.md section 8 asks for, and `parseRetryAfter` handles the
  HTTP-date form as well as the seconds count (CS-072 folded in).
- **Files:** `src/core/history.ts`, `src/core/history.test.ts`, `src/core/queue.ts`,
  `src/core/queue.test.ts`, `src/backends/{trakt,anilist}.ts`

### CS-069 — Reading connectors never reported progress
- [x] **Depends on:** CS-027, CS-044 · **Est:** 20
- **Status:** Done. `genericReading.read()`, `ao3.read()` and `royal-road.read()` all called the
  generic read with a hardcoded `progress: 0`, and the reading rule needs `progress >= 0.9` with
  30 s of dwell, so those connectors could only ever scrobble on a chapter change — against the
  ticket acceptance for both CS-055 and CS-056. `scrollDepth` now lives in `generic-reading.ts`
  (with its own tests for short pages, overscroll and an unmeasurable document) and every reading
  connector passes it. Both site connectors also stopped reporting the URL's chapter *id* as a
  chapter number, and AO3 gained its author byline as `MediaState.creator`.
- **Files:** `src/connectors/generic-reading.ts`, `generic-reading.test.ts`, `royal-road.ts`,
  `royal-road.test.ts`, `ao3.ts`, `ao3.test.ts`, `src/types.ts`, fixtures

### CS-070 — Book template connector, for real this time
- [x] **Depends on:** CS-054, CS-061 · **Est:** 25
- **Status:** Done. CS-054 was checked off against a `read()` that only ever returned `null` and a
  module CS-059 had to list as unreachable. `src/core/book-templates.ts` now carries the template
  data and the pure parsers; `book-template.ts` reads a page's book metadata and is selected by a
  new `DOCUMENT_TEMPLATES` probe in the registry (metadata, not a domain or a global, is what a
  book page announces). `MediaState.creator` is new and optional, because "author" had nowhere to
  go after CS-063's rule that a field with no reader does not belong in the contract; the history
  view reads it. The registry test no longer lists `book-template` as unreachable.
- **Files:** `src/core/book-templates.ts`, `book-templates.test.ts`, `src/connectors/book-template.ts`,
  `book-template.test.ts`, `src/connectors/index.ts`, `index.test.ts`, `src/types.ts`, fixtures

### CS-071 — Pano parity: blocklist and CSV export
- [x] **Depends on:** CS-013, CS-014 · **Est:** 20
- **Status:** Done. Pano Scrobbler's block feature and its CSV export are the two that transfer
  cleanly to a browser extension (docs/PANO.md lists the rest and why they do not).
  `src/core/blocklist.ts` matches a title substring or a site host/pattern and `handleHeartbeat`
  consults it before the tracker, so a blocked page opens no session and writes nothing anywhere;
  the options page's Rules tab edits both lists. `toCsv` in `src/core/backup.ts` writes the local
  log for spreadsheets, with RFC 4180 quoting and the event id first, and Backup.svelte offers it
  next to the JSON envelope. Deliberately not ported: auto-skip and mute, which would mean the
  extension trying to control the page's player.
- **Files:** `src/core/blocklist.ts`, `blocklist.test.ts`, `src/core/backup.ts`, `backup.test.ts`,
  `src/core/messages.ts`, `src/entrypoints/options/{Rules,Backup}.svelte`, `docs/PANO.md`

### CS-072 — Retry-After as RFC 7231 defines it
- [x] **Depends on:** CS-017 · **Est:** 5
- **Status:** Done, folded into CS-068. Header parsing lives in one place,
  `parseRetryAfter(header, now)`, which accepts an integer seconds count or an HTTP-date, treats a
  past date as zero, and returns undefined for a missing or malformed value; Trakt and AniList use
  it, and the queue never waits less than its own backoff step.
- **Files:** `src/core/queue.ts`, `queue.test.ts`, `src/backends/{trakt,anilist}.ts`

### CS-073 — The community connector repository is inert, and its signature check always passes
- [x] **Depends on:** CS-045 · **Est:** 30
- **Goal:** CS-045 is checked off, but nothing calls it: `getAllConnectors` still carries a `TODO`
  and never loads a repository, `fetchConnectorDefinition` ignores the id it is asked for and
  returns the first entry it finds, `createCommunityConnector.read()` reports `progress: 0` (the
  defect CS-059 fixed for `dynamic`, which would silence scrobbling on every origin such a
  connector claimed), `createCmsTemplateConnector` is referenced only by its own test, and
  `verifySignature` returns `true` unconditionally while the ticket's goal says "signed JSON
  connector definitions". A no-op signature check that looks like verification is the one item here
  worth treating as a security finding rather than as unfinished work.
- **Files:** `src/core/community-connector.ts`, `community-connector-repository.ts`,
  `src/core/cms-templates.ts`, `src/connectors/index.ts`
- **Do:** Decide the feature's real shape before writing it: either wire it end to end (fetch,
  verify against a pinned key, load into `pickConnector`, request the origin's permission) or
  reduce it to what is actually implemented and delete the rest. Either way `verifySignature` must
  fail closed.
- **Acceptance:** A connector added to a configured repository is selectable after a refresh with
  no new build; an unsigned or wrongly signed definition is rejected; `getAllConnectors` no longer
  returns a hardcoded array regardless of configuration.

### CS-074 — Manual retry for an event the queue gave up on
- [x] **Depends on:** CS-068 · **Est:** 15
- **Goal:** ARCHITECTURE.md section 8 says an exhausted event "stays visible in the history UI with
  a manual retry". It is visible (history shows `Failed` and the error), but there is no retry.
- **Files:** `src/core/queue.ts`, `src/entrypoints/options/History.svelte`
- **Do:** `retryEvent(id)` resets `status` to `queued`, clears `attempts` and `nextAttemptAt`, and
  leaves `delivered` alone so a backend that already took the event is not re-sent; the history row
  offers it for `failed` entries and the popup's queue summary follows.
- **Acceptance:** A failed event can be retried from the options page, a backend marked `ok` is
  never re-sent by that retry, and the test covers both.

### CS-075 — Let the user set the scrobble thresholds
- [x] **Depends on:** CS-008, CS-013 · **Est:** 25
- **Goal:** The 80% video threshold, the 60 s minimum duration and the reading rule's 30 s + 90%
  are all constants in `src/core/tracker.ts`. Every comparable scrobbler lets the user change at
  least the percentage, because "I watched enough of it" differs by content and by person.
- **Files:** `src/core/tracker.ts`, `src/core/tracker.test.ts`, `src/entrypoints/options/` (a
  settings section), `src/core/storage.ts` (the `settings` shape)
- **Do:** Read the thresholds from `settings` with the current values as defaults, validate on
  write (0..1, positive minimum), and keep the tracker's pure `step` testable by passing the
  thresholds in rather than reading storage inside it.
- **Acceptance:** Changing the percentage in the options page changes when the next scrobble fires
  without a reload; an out-of-range value is rejected; the table-driven tracker tests still pass
  against the defaults.

### CS-076 — Period filter in history, and change indicators in stats
- [x] **Depends on:** CS-013, CS-038 · **Est:** 20
- **Goal:** Pano can show scrobbles "from a specific time" and its charts carry change indicators.
  This project's history filters by substring only and its stats are absolute, so "did I watch more
  this month?" needs mental arithmetic.
- **Files:** `src/core/history.ts`, `src/entrypoints/options/{History,Stats}.svelte`,
  `src/entrypoints/options/stats.ts`
- **Do:** A since/until filter over `createdAt` (pure, in `src/core/history.ts`), and a
  `comparePeriods` helper for stats that returns the previous period's count and the delta.
- **Acceptance:** Filtering to a period shows exactly those entries; the delta matches a
  hand-computed fixture and reads as 0 rather than `NaN` when the previous period is empty.

### CS-077 — Correct an existing scrobble instead of deleting it
- [x] **Depends on:** CS-025, CS-013 · **Est:** 25
- **Goal:** When a connector gets the season, episode or chapter wrong, the only recourse is to
  delete the entry, which loses the record entirely. Pano lets the user edit a scrobble and
  remembers the correction.
- **Files:** `src/entrypoints/options/History.svelte`, `src/core/history.ts`, `src/core/confirmation.ts`
- **Do:** Edit the position fields on one entry, re-stamp its idempotency key from the corrected
  identity, re-queue it if it had not been delivered, and remember the correction as an alias for
  that raw title. Already-delivered entries are marked as corrected rather than re-sent.
- **Acceptance:** Editing episode 3 to 4 in the UI leaves one entry with the new number that is
  delivered to the connected services; the same page on the next scrobble uses the correction.

### CS-078 — An undo window between "consumed" and "sent"
- [x] **Depends on:** CS-066 · **Est:** 20
- **Goal:** Pano shows what it is about to scrobble and lets you cancel it. This project's
  `background.ts` drains immediately after queueing, so the window between the tracker deciding and
  a service receiving is milliseconds.
- **Files:** `src/entrypoints/background.ts`, `src/core/queue.ts`, `src/entrypoints/popup/`
- **Do:** A short delay before the first drain attempt (a `nextAttemptAt` in the near future is
  enough, no timer needed), with the popup showing the pending event and a cancel action that
  removes it from the queue.
- **Acceptance:** A queued event is still cancellable for the configured window and cannot be
  cancelled after a backend has taken it.

### CS-080 — Logging with levels, off by default
- [x] **Depends on:** CS-047 · **Est:** 15
- **Goal:** A connector that silently returns `null` on a changed site is invisible except for the
  "last read" timestamp. Pano ships a logger with a user-facing level. A debug switch that records
  connector decisions locally (never to a server) is the honest way to make breakage reportable.
- **Files:** `src/core/logger.ts` (new), `src/connectors/*` call sites, options page toggle
- **Do:** Ring buffer in `browser.storage.session` bounded by entry count, opt-in, and explicitly
  documented as never containing page URLs unless the user turns URL logging on too.
- **Acceptance:** With logging off nothing is written; with it on, the last N decisions can be
  exported to attach to a bug report.

### CS-081 — Automated store publishing scripts
- [x] **Depends on:** CS-042 · **Est:** 15
- **Goal:** Automated release workflow packaging and upload scripts for Chrome Web Store Developer API and Mozilla AMO.
- **Files:** `src/core/publish.ts`, `src/core/publish.test.ts`, `scripts/publish.mjs`, `.github/workflows/release.yml`
- **Do:** API clients that validate credentials, request Google OAuth tokens / sign AMO JWTs, and upload built zips on tagged releases.
- **Acceptance:** Unit tests verify payload and validation contracts; dry-run cleanly skips when credentials are absent; release workflow builds and attaches both bundles.

### CS-082 — Heartbeat batch storage reads and Firefox data collection config
- [x] **Depends on:** CS-071, CS-080 · **Est:** 15
- **Goal:** Resolve ponytail marker in `src/core/messages.ts` by batching storage reads per heartbeat; silence Firefox data collection build warning.
- **Files:** `src/core/storage.ts`, `src/core/storage.test.ts`, `src/core/messages.ts`, `src/core/messages.test.ts`, `wxt.config.ts`
- **Do:** Add `getMany` helper to `src/core/storage.ts` using `browser.storage.local.get` with multi-key array; update `handleHeartbeat` to read session and settings concurrently in one call; configure `wxt.config.ts` to suppress Firefox data collection warning.
- **Acceptance:** `getMany` reads multiple keys in one call; `handleHeartbeat` tests pass with batched storage; `pnpm build:firefox` produces zero warnings.

### CS-083 — Hardcover book tracking backend adapter
- [x] **Depends on:** CS-036, CS-070 · **Est:** 25
- **Goal:** Dedicated book tracking backend for `novel` kind via Hardcover's GraphQL API.
- **Files:** `src/types.ts`, `src/backends/hardcover.ts`, `src/backends/hardcover.test.ts`, `src/backends/index.ts`
- **Do:** Add `'hardcover'` to `ResolvedMedia.ids`; implement `createHardcover` with API token auth, GraphQL search, reading progress update, and error handling; register in backends list.
- **Acceptance:** Unit tests verify search queries and progress mutation payloads against GraphQL fixtures; 401 throws unauthorized; types compile.

### CS-084 — KOSync reading progress adapter
- [x] **Depends on:** CS-032, CS-083 · **Est:** 20
- **Goal:** Sync reading progress to KOSync compatible endpoints (KOReader ecosystem) for manga and novels.
- **Files:** `src/backends/kosync.ts`, `src/backends/kosync.test.ts`, `src/backends/index.ts`
- **Do:** Implement `createKOSync` with `needsResolution: false` supporting `novel` and `manga`; authenticate via `/users/auth` and push progress to `/syncs/progress`; register in backends list.
- **Acceptance:** Unit tests verify authentication and progress payloads; 401 and network errors throw `HttpError`; unconfigured state returns `isConnected: false`.

### CS-085 — Storage chain pruning, atomic queue drain, and backup import capping
- [x] **Depends on:** CS-082, CS-078 · **Est:** 15
- **Goal:** Seal memory leak in storage chains, avoid queue drain race conditions, and enforce history cap on backup import.
- **Files:** `src/core/storage.ts`, `src/core/storage.test.ts`, `src/core/queue.ts`, `src/core/queue.test.ts`, `src/core/backup.ts`, `src/core/backup.test.ts`, `docs/AUDIT.md`
- **Do:** Prune settled promise chains in storage; use atomic update in queue drain and batch history updates; enforce history limit and validate shapes in backup import.
- **Acceptance:** Storage chains count resets to 0 after settled updates; drain preserves concurrently enqueued events; backup imports cap history at 5000 and reject corrupted records; all test suites pass.

### CS-086 — Automated dependency security updates and human gates register
- [x] **Depends on:** CS-004 · **Est:** 10
- **Goal:** Skeleton gates 2 and 4 compliance via Dependabot configuration and human gates register.
- **Files:** `.github/dependabot.yml`, `HUMAN-GATES.md`
- **Do:** Create `.github/dependabot.yml` configured for weekly pnpm dependency updates. Create `HUMAN-GATES.md` tracking store registrations, OAuth app secrets, and backup drill requirements.
- **Acceptance:** Production skeleton probe gates 2 and 4 pass (or report active human gates); Dependabot syntax valid.

### CS-087 — Extension release rollback runbook
- [x] **Depends on:** CS-081 · **Est:** 10
- **Goal:** Document release rollback procedures across Chrome Web Store and Mozilla AMO for skeleton gate 8.
- **Files:** `docs/ops/rollback.md`
- **Do:** Add rollback runbook covering code rollback (publishing expedited revision), storage schema versioning, and user data recovery steps.
- **Acceptance:** `docs/ops/rollback.md` exists and covers code/deploy, schema/migration, and data recovery per skeleton gate 8 criteria.

### CS-088 — Webtoons connector never fires on real pages
- [x] **Est:** 5
- **Goal:** The webtoons connector claimed `*://webtoons.com/en/title/*/*`, but real episodes load at
  `https://www.webtoons.com/en/{genre}/{series-slug}/ep-{n}/viewer` on the `www` and `m` subdomains,
  so pickConnector never returned it, and its `read()` hardcoded scroll depth `0` — progress was always
  0, so even a claimed page could never open a tracker session. Found by live-testing real webtoons.com.
- **Files:** `src/connectors/webtoons.ts`, `src/connectors/site-connectors.test.ts`
- **Do:** Match `*://*.webtoons.com/*` (subdomain prefix is optional, so bare and www/m hosts all claim),
  measure real scroll depth in `read()`, and set `connectorId` to `webtoons` on the read result (kind was
  already overridden to `manga`). Tests updated to the real viewer URL shape plus www/m/bare-host claims
  and scroll-through progress.
- **Acceptance:** pickConnector claims www/m/bare webtoons.com viewer URLs; readWebtoonsState reports
  `connectorId: 'webtoons'`, `kind: 'manga'`, and pass-through progress. Live check on The God of High
  School ep-1 viewer persisted a `manga` scrobble at progress 1.

### CS-089: Anodized Cover-Tint UI overhaul and functional fixes (WP-1..WP-7)
- [x] **Est:** 40
- **Goal:** Execute `implementation_plan.md` (`WP-1`..`WP-7`): the Anodized Cover-Tint visual
  direction across popup, page toast, and options, plus functional fixes (cancelled-event isolation,
  instant reading detection, safe Chrome permission handoff, popup stepper, options IA consolidation,
  webhook edit/test, history void/retry polish).
- **Files:** `src/ui/cover-tint.ts`, `src/ui/theme.css`, `src/core/queue.ts`,
  `src/core/page-toast.ts`, `src/entrypoints/scrobbler.content.ts`, `src/entrypoints/popup/*`,
  `src/entrypoints/options/*`, `src/ui/navigation.ts`, `src/backends/webhook-form.ts`,
  `src/core/site-toggle.ts`, matching `*.test.ts` files.
- **Do:** Deterministic `coverPalette`/`thumbGradient`, dark-first theme tokens with light parity,
  `CANCELLED_ERROR`/`isCancelledEvent`, zero `%` telemetry in toast and popup, 400ms trailing scroll
  coalescing, Study 0 Shadow DOM toast with live `ToastTint`, Study 0 popup with subbar inside hero
  card, `?grant=` permission handoff into Options with a real user gesture, 5-tab Options rail,
  History `Void` badges/inline errors/`Clear filters`/retry-then-sync, and Webhook prefill/Edit/Test.
- **Acceptance:** `pnpm lint && pnpm check && vitest run && pnpm build && pnpm build:firefox`
  clean; `src/types.ts` diff empty; zero em dashes and zero remote fonts in `src/`.




### CS-090: Expand preloaded site catalog to 183 sites
- [x] **Est:** 8
- **Goal:** Grow `SITE_CATALOG` from 47 to 183 curated sites across all six categories
  (user-requested over three rounds; the final round targeted "the most popular" sites).
- **Files:** `src/core/site-catalog.ts`, `CHANGELOG.md`
- **Do:** Keep `*://host/*` origin patterns only, unique kebab-case ids, `connectorType:
  'generic'` for everything without a bespoke connector. Batch-verify candidate domains over
  HTTP before adding; add a small set of famous geo-blocked domains (CN/RU/JP) on name
  recognition with a changelog note.
- **Acceptance:** catalog test passes (six non-empty categories, every built-in connector
  listed, pattern shape enforced); `pnpm lint && pnpm check && pnpm test && pnpm build` clean.

### CS-091: Isolate reading chapter completion

- [x] **Est:** 8
- **Goal:** Record each chapter independently and attribute forward navigation to the chapter left.
- **Files:** `src/core/tracker.ts`, `src/core/tracker.test.ts`, `docs/ARCHITECTURE.md`
- **Acceptance:** Consecutive completed chapters each produce one event; forward navigation records
  the previous chapter and its URL, including fractional numbers; backward navigation does not
  emit a completion; dwell is not carried into another chapter. Full CI must pass before closing.
- **Verification note (2026-12-25):** The chapter isolation behavior and regression tests were
  already present in `src/core/tracker.ts` and `src/core/tracker.test.ts` from earlier work.
  Focused tracker tests passed (45/45) after removing a leftover test comment. The tracker
  implementation resets session dwell and scrobbled state for each chapter identity and rejects
  backward navigation as completion evidence.

### CS-092: Safe portable history backups

- [x] **Depends on:** CS-085 · **Est:** 8
- **Goal:** Stop credential/configuration export and import, prevent automatic delivery from an
  archive, preserve newest records at the current history cap and neutralize spreadsheet formulas.
- **Files:** `src/core/backup.ts`, `src/core/backup.test.ts`, `src/core/journeys.test.ts`,
  `src/entrypoints/options/Backup.svelte`.
- **Acceptance:** Version 2 exports only portable history; v1 imports ignore unrelated keys and
  convert unsent queue records to inert history. Stable IDs and successful delivery markers
  survive; no automatic replay, no old-archive eviction of newer rows, no CSV formula cells.
  Test-first red/green and full CI required.

### External audit repair queue (Parts 1–4)

The [consolidated specification](research/CONSOLIDATED_EXTENSION_AUDIT.md) is the canonical
defect register, source paths, reproduction steps, regression tests and acceptance criteria.
CS-092 is complete; the following are open. Each DEF ID is an independent implementation slice;
check it only after its regression and exact-head CI pass. Severity is triage, not proof of
a live API failure. Reproduce source findings and verify provider contracts before changing code.

#### CS-092b: Portable backup follow-up

- [x] DEF-001: finite video progress clamping and legacy normalization.
- [x] DEF-002: preserve historical delivery evidence without cross-account receipt promotion.
- [x] DEF-003: bounded import, quota failure, safe identity URL and Firefox download lifecycle.
- **Gate:** no valid completed event dropped; no automatic replay or unsafe receipt merging.

CS-092b verification: [full CI (758 tests)](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47226972319) and [Firefox 161.0 actual JSON download](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47226972340) at 9012041. The collision test preserves local flags; account-scoped receipts remain deferred. The Firefox probe used a fresh empty history and did not verify all export/import journeys.

#### CS-093: Storage, manifest and security foundation

- [ ] DEF-004: verify Gecko ID status, consent declaration, manifest/source package validation.
  Runtime consent implementation and native Firefox 161.0 fixture verified; see
  [consent gate](research/FIREFOX_CONSENT_GATE.md). Owner AMO identity confirmation and
  final release package/privacy review remain human release gates.
- [x] DEF-005: cross-context mutation ownership, short locks and settings writers.
- [x] DEF-006: clone-safe storage fakes and regression tests.
  Verified at 8131fd8: [full CI](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47233574117)
  (772 tests, 74 files), [native Chromium and Firefox contention](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47233574222).
  See [storage verification](research/STORAGE_FOUNDATION_VERIFICATION.md). Direct writes and
  multi-key transactions are not protected by per-key update locks; worker/page lifecycle and
  queue claims remain separate gates.
- [x] DEF-007: endpoint policy, timeout, credential migration and connect/test validation.
- [x] DEF-008: disable unsafe community feeds/cached definitions until authenticated full-payload
  signing and schema validation exist.
  Verification: [809 tests, 75 files](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47235554128) at 72fc47d; [endpoint and feed security notes](research/ENDPOINT_FEED_SECURITY.md).
  CS-093 implementation slices complete, subject to final exact-head CI. DEF-004 human release
  gates remain open. No live provider contract verification or store approval claimed.
- **Gate:** no lost concurrent settings updates, no untrusted feed execution; actual browser
  lock/permission tests, accurate manifest. No unverified signing or SSRF guarantees.

#### CS-094: Delivery state and cancellation

- [x] DEF-009: persist partial delivery outcomes and repair lagging history projection.
- [x] DEF-010: single-flight drain, durable claims, uncertain outcomes and scheduler recovery.
- [x] DEF-011: classify auth vs forbidden/throttled without wiping configuration.
- [x] DEF-012: terminal failures, explicit retry and per-destination backoff.
- [x] DEF-013: undo deadline, cancellation/deletion, late receipts and toast/scheduler agreement within the CS-094 scope.
- **Verification:** PR #22 implementation at `1890d4c`: [permanent CI](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47288706415),
  [850 regression tests](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47288706345), [real Chromium worker recovery](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47288707374).
  Final cleanup-head CI and merge are still required. Account-scoped receipts, atomic ledger and
  real content-script toast/Cancel response verification remain E1/E3 and CS-097a/E2 gates.
- **Gate:** deterministic overlapping drains and partial failures do not duplicate sends; pending
  deletion/cancel prevents new sends; unknown outcomes are held for reconciliation.

#### CS-095: Capture, resolver, permissions and privacy

- [x] DEF-014 (PR A scope): UUIDv7 occurrence identity, isolated sessions, observed completion, durable pending capture and startup recovery.
- [x] DEF-015 (PR A scope): scoped aliases/cache, per-destination resolution, scoring, cleanup and confirmation.
- **PR A evidence:** [behavioral red run](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47290259548), [permanent CI](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47293098154), [891-test boundary verification](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47293098171) at `df0e8c4`. Cleanup head `6564b0a` passed CI and PR #23 merged at `edcc581`. Multi-key ACID durability remains E1; real browser capture/restart and popup response remain E2.
- [x] DEF-016 (PR B scope): trusted sender validation, explicit site intent, revocation and match patterns.
- [x] DEF-017 (PR B scope): bounded regex/rules preview, finite thresholds, blocklist and redacted logging.
- **PR B evidence:** [behavioral red run](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47295267488), [permanent CI](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47298772486), [926-test independent verification](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47298772549) at `adb9ae7`. See [verification notes](research/PERMISSION_PRIVACY_VERIFICATION.md). Cleanup-head CI and squash merge remain required. E2 real-browser permission/capture tests remain separate release gates.
- **Gate:** real browser and clone-safe tests for tab/frame, crash, rewatch, multi-backend,
  malformed messages and revocation. Move necessary E1 atomic substrate here.

#### CS-096: Backend contracts and account UI

- [x] DEF-018 (PR A implementation/contract-shape scope): Simkl AUTH V2, search, history and token rotation.
- [x] DEF-019 (PR A implementation scope, provisional contract): MyAnimeList v2 hosts, forms, node mapping and remote high-water. Official primary-source or authorized sandbox validation remains open for release.
- [x] DEF-020 (PR A implementation/contract-shape scope): Trakt current auth host, history, refresh and device-code UX.
- PR A evidence: [verification notes](research/CS-096A_PROVIDER_CONTRACTS.md), [permanent CI](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47303232188), [970-test independent verification](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47303232354), [Chromium Accounts interaction](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47303232303) at `45d9cb2`. PR #25 merged at `c418914`. Live provider acceptance remains unverified.
- [x] DEF-021: Hardcover (implementation and contract-shape verification).
- [x] DEF-022: Kitsu, NeoDB, AniList, KOSync and webhook (implementation and contract-shape verification; unsupported auth disabled).
- [x] DEF-023: account state and errors (implementation and Chromium interaction verification).
- PR B evidence: [CS-096B verification](research/CS-096B_PROVIDER_CONTRACTS.md), [permanent CI](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47310647604), [1,021-test independent verification](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47310647687), [Accounts Chromium](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47310647533), [Trakt Chromium](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47310647588) at `d7043677298c2bfc290d9d2f1918734c780633f8`. Post-cleanup CI and squash merge required. Authenticated live acceptance remains unverified.
- **Gate:** current primary API evidence and exact request/response tests; authorized live
  verification before Verified label. Unsupported legacy auth disabled safely.

#### CS-097a: Connectors, lifecycle and UI

- [x] DEF-024: curated catalog risk, scoped permissions, dynamic connector performance/routing. (CS-097a verified implementation scope).
- [x] DEF-025: metadata/reader/CMS correctness and actual evidence of consumption. (CS-097a verified implementation scope).
- [x] DEF-026: hidden/resume, context invalidation, SPA and last-read tracking. (CS-097a verified implementation scope).
- [x] DEF-027: date-safe statistics and completion eligibility. (CS-097a verified implementation scope).
- [x] DEF-028: popup, confirmation, history corrections and first-run interaction. (CS-097a verified implementation scope).
- **Evidence:** [CS-097a verification](research/CS-097A_RED_FIRST_HANDOFF.md) at `18f045e8686b55c56e21cd6be8a95629c9713acd`: [permanent CI](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47318904931), [independent verification](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47318905285), [popup/History Chromium](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47318904945), [Trakt Chromium](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47318905900).
- **Gate:** exact implementation head passed 1,087 unit tests, all 26 calendar tests in each of three timezones, six popup/History and three Trakt Chromium scenarios. Post-cleanup permanent CI and squash merge required.
- **Remaining release gates:** broader curated-catalog policy/live site review, real permission revocation and extension invalidation journeys, full MV3 toast/undo and Firefox interaction verification, provider acceptance, E1/E2. See verification notes for boundaries; no blanket claim that every site or historical audit subcase has been certified.

#### CS-098 (E1): Authoritative IndexedDB ledger

- [x] Transactional capture/outbox/checkpoints, versioned migration, quota handling, indexed
  pagination, retention without silent eviction and bounded portable archives.
- **Complete within agreed E1 scope:** implementation and privacy cleanup verified at
  `fd7da8e94770152682bfc14fb26a8495770393e7`; 1,119/1,119 unit tests, 11/11 native Chromium scenarios, 3/3 Trakt scenarios,
  zero lint/type errors, Chrome/Firefox builds and web-ext lint. [Permanent CI](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47332115026), [independent suite](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47332115057), [Chromium](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47332115116), [native quota](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47332115040), [Trakt](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47332115047).
- **Gate evidence:** [ledger verification](research/CS-098_LEDGER_CONTRACT.md) includes
  native 10k/100k/1m indexed benchmarks, dedicated-worker mid-migration rollback,
  actual MV3 worker restart persistence, extension quota injection and genuine loopback
  quota exhaustion/recovery. Post-cleanup permanent CI and Trakt must pass before squash merge.
- **Deferred to E4 by agreed scope:** complete streaming/segmented JSON and CSV exports
  above 25,000 records and unbounded statistics. Current statistics explicitly identify their
  newest-25,000 sample and exact total; complete oversized exports fail closed. No silent eviction.
- **Evidence boundary:** no forced MV3 kill during a migration transaction, no million-row
  end-to-end UI memory certification, no live provider acceptance; E2 remains open.

#### CS-097b (E2): Real-browser release verification

- [x] Required automated E2 scope: Chromium and Firefox actual builds, deterministic fixtures,
  real UI/permission/worker lifecycle, Cancel, uncertain delivery recovery, SPA stale response,
  explicit drain contention and privileged message boundary verification.
- **Evidence:** `f5ff0a96f2de40e7f5a2b419d2b144a7c6810fe6` passed 1,141/1,141 unit tests, [Permanent CI](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47341649237), [Chromium 5/5 and Firefox 2/2](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47341649139) and [Trakt 3/3](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47341649135). See [browser verification](research/CS-097B_BROWSER_VERIFICATION.md).
- **Closeout gate:** exact cleanup-head CI and squash merge of PR #29 remain required.
- **Release boundary:** Native permission prompts, AMO source-package validation, dated representative live-site compatibility and authenticated provider acceptance remain manual E4 release gates. Firefox delivery/revocation and application toggle-off/re-grant are optional E2 extensions, not certified. Firefox web-ext lint reports zero errors and one existing bundled Svelte `innerHTML` warning (`UNSAFE_VAR_ASSIGNMENT`); application HTML-sink inspection passed. No store approval or live provider acceptance is claimed.

#### Later phases

- [x] E3 / CS-099: Capability-typed destination SDK, shared conformance suite and first compatible self-hosted target. On master at `ff54347`. Preserve account-scoped receipts, migration preview and resumable projection requirements.
  - Exact implementation HEAD `95c8999b2c8c4ee3cee26b47b1afad7fed819d50`: [Permanent CI](https://github.com/smresponsibilities/OmniScrobbler/actions/runs/47373529504) passed Prettier, Oxlint (0 errors, 3 warnings), type checking (0 errors/warnings), 1,196/1,196 unit and conformance tests across 84 files, Chromium and Firefox production builds, application HTML-sink inspection and web-ext lint (0 errors/notices, 1 existing bundled Svelte innerHTML warning). [Independent verification](https://github.com/smresponsibilities/OmniScrobbler/actions/runs/47373529461) independently passed all 1,196 tests and type checking. [Browser journeys](https://github.com/smresponsibilities/OmniScrobbler/actions/runs/47373529860) passed Chromium 5/5, including interruption and late-response races, and Firefox 2/2. [Trakt probe](https://github.com/smresponsibilities/OmniScrobbler/actions/runs/47373529483) passed 3/3.
  - Ryot CE native GraphQL source pin: `v10.5.5` / `b42a77098289515a0f05647fc4d9577d5f82efcd`; `supportsIdempotencyKey: false`. Live Ryot CE instance acceptance, including actual movie and episode history readback without a Pro key, is an explicit manual E4 release gate, not certified by these tests. Retain all existing E4 manual release gates, including live provider acceptance, representative live sites, native permission prompts, AMO source-package validation, and the existing bundled Svelte warning. Post-cleanup exact-head CI and authorized squash merge remain required; no release or live provider write is claimed.
  - [Detailed SDK evidence](research/CS-099_DESTINATION_SDK.md).
- [x] E3 / CS-100: Cross-provider backfill and ID-graph migration. On master at `c41639b`.
  - Exact implementation HEAD `751e394627b2f14bbc5efc9ab82520db5e4bbeea`: [Permanent CI](https://github.com/smresponsibilities/OmniScrobbler/actions/runs/47386080737) passed Prettier, Oxlint (0 errors, 3 existing warnings), type checking (0 errors/warnings), 1,238/1,238 tests across 85 files, Chromium and Firefox production builds, HTML-sink inspection and web-ext lint (0 errors/notices, 1 existing bundled Svelte innerHTML warning). [Independent verification](https://github.com/smresponsibilities/OmniScrobbler/actions/runs/47386080662) passed all 1,196 baseline and 42 backfill acceptance tests. [Real-browser journeys](https://github.com/smresponsibilities/OmniScrobbler/actions/runs/47386080698) passed Chromium 5/5, including E2-04 actual MV3 interruption after POST, uncertain receipt and no replay, and Firefox 2/2, including authoritative ledger initialization and history reload. [Trakt probe](https://github.com/smresponsibilities/OmniScrobbler/actions/runs/47386080759) passed 3/3.
  - Chromium regression on `3ac1edef`: content-script registration rejected the bundle as not UTF-8 encoded. The fix removes the U+FFFF sentinel (a Unicode noncharacter that can be emitted literally by bundlers) from the backfill key ranges. `src/core/ledger/backfill-records.ts:10–14,25–27` uses inclusive prefix lower bounds and exclusive prefix-increment upper bounds (`:` to `;`), not an ASCII suffix cap. Every suffix, including arbitrary Unicode, sorts within these bounds; neighboring prefixes remain excluded. `src/core/ledger/ledger.ts:311,872` uses these helpers for occurrence-specific archive and whole-backfill metadata deletion. The exact-head Chromium rerun passed all five journeys. The prior failing log is consistent with literal noncharacter emission; no failed bundle byte artifact was retained to independently prove the byte sequence.
  - The v1 native store names, key paths and indexes are unchanged; versioned logical meta records persist run epochs, checkpoints, account ownership, pacing fences and archived account receipts. The normal queue/SDK remains the only delivery owner. External ledger revision drift conservatively blocks execution and requires a fresh confirmed preview. The 42 acceptance tests exercise fake-indexeddb, not actual MV3 backfill-run interruption or long-running multi-context contention; those remain integration obligations, alongside live provider acceptance (including Ryot CE), native permission prompts and store packaging. No UI activation, live provider writes or release certification is claimed. Post-cleanup exact-head CI and squash merge of PR #31 remain required.
  - [Detailed backfill evidence](research/CS-100_BACKFILL_ID_GRAPH.md).
- [ ] E4: Local product polish, manual entry, course pilot, private graph and safe export.
  Include streaming/segmented portable archives above 25,000 records and unbounded statistics,
  with bounded memory, consistent snapshots and explicit progress/error reporting.
- [x] E4 / CS-101: Unbounded cursor-streamed exports and analytics. On master at `c61ad2e`.
  - Exact certified implementation HEAD `24dd30e5dc4a45506f46c65e5d775f003ca16e8e`: [Permanent CI](https://github.com/smresponsibilities/OmniScrobbler/actions/runs/47417016805) passed Prettier, Oxlint (0 errors, 3 existing warnings), type checking (0 errors/warnings), 1,282/1,282 tests across 86 files, Chromium and Firefox production builds, HTML-sink inspection and web-ext lint (0 errors/notices, 1 existing bundled Svelte innerHTML warning). [Independent verification](https://github.com/smresponsibilities/OmniScrobbler/actions/runs/47417016855) passed all 1,238 baseline and 44 CS-101 acceptance cases. [Real-browser journeys](https://github.com/smresponsibilities/OmniScrobbler/actions/runs/47417016978) passed Chromium 6/6 (25,006 exported records) and Firefox 3/3 (25,002 exported records), including real JSON downloads, cancellation without publication, query/fragment scrubbing and exact Stats totals and top-title counts after seeding 25,001 additional occurrences in native IndexedDB. [Trakt probe](https://github.com/smresponsibilities/OmniScrobbler/actions/runs/47417016918) passed 3/3.
  - Source boundary inspection found no literal Unicode noncharacters or escaped noncharacter sentinels in analytics.ts, local-stage.ts, backup-parts.ts or backup.ts. The reader uses compound array upper keys and the existing Unicode-safe archive prefix bounds; no U+FFFF sentinel is introduced. The import limits remain 64 MiB per file, 25,000 records and the 8 MiB legacy retained-history budget. The only change to backup.ts from Slice 1 is exporting its existing portableEvent function; import validation and inert idempotent merge behavior remain unchanged. Production Backup and Stats consumers use cursor streaming, while bounded compatibility helpers remain for legacy callers/tests.
  - Follow-up verification remains required for forced-process-termination scratch database reclamation and large multipart download/restore. The new native-browser journeys certify single-file JSON download above the former record cap, not arbitrary-size multipart recovery or full browser/provider parity. Keep the manual E4 gates, including native permission prompts, representative live sites, live provider acceptance (including Ryot CE), AMO source package validation and the existing bundled Svelte innerHTML warning. CS-102 and CS-103 remain separate pending tickets. Post-cleanup exact-head CI and authorized squash merge of PR #32 remain required; no release or live provider writes are certified.
  - [Detailed streaming evidence](research/CS-101_STREAMING_EXPORTS_ANALYTICS.md).
- [x] E4 / CS-102: Live scrobble inspector and uncertain receipt triage. PR #33 merged at `c6fccbe3224656751ee1bc575944f2a3a8d7ed69` after post-cleanup verification.
  - Exact certified implementation HEAD `e6234e8dc619058e8e70b22eeb51d606b6362bfb`: [Permanent CI](https://github.com/smresponsibilities/OmniScrobbler/actions/runs/47431309398) passed Prettier, Oxlint (0 errors, 3 existing warnings), type checking (0 errors/warnings), 1,329/1,329 unit/triage tests across 87 files, Chrome and Firefox production builds, HTML-sink inspection and web-ext lint (0 errors/notices, 1 existing bundled tracker/Svelte innerHTML warning). [Independent verification](https://github.com/smresponsibilities/OmniScrobbler/actions/runs/47431309429) passed 1,282/1,282 baseline and 47/47 CS-102 acceptance cases. [Real-browser journeys](https://github.com/smresponsibilities/OmniScrobbler/actions/runs/47431309446) passed Chromium 7/7 and Firefox 4/4. [Trakt Accounts probe](https://github.com/smresponsibilities/OmniScrobbler/actions/runs/47431309403) passed 3/3.
  - The native occurrence-wide uncertain retry bypass is closed (`queue.ts:910–935`); manual retry is receipt-scoped, with durable single-shot claim and duplicate-risk acknowledgement. Static boundary audit verified `background.ts:216–232` gates diagnostic reads and all triage mutations through `trustedUi`, and `message-boundary.ts:61–88` checks extension identity, origin, permitted page and frame/tab provenance. The pre-dispatch account revalidation in `retry.ts:112–115` on e43487c8 is now at `retry.ts:117–120` after formatting. Source scans of retry.ts, records.ts, DiagnosticPanel.svelte and TriagePanel.svelte found zero UTF-8 noncharacters, zero escaped noncharacter sentinels and zero new innerHTML or Svelte `{@html}` sinks. No new web-ext lint warning was introduced.
  - Remaining scope: browser.storage and IndexedDB do not share an atomic transaction; local configuration is rechecked before dispatch but this is not a cross-store atomic guarantee. Live inspector evidence covers capture-stage decisions, not comprehensive destination-stage instrumentation or every unmatched/permission-denied path. Firefox certifies live inspector, local Confirm/Dismiss and blocked Retry Once, not live provider delivery; Chromium certifies explicit single retry using the isolated loopback transport. Trakt uses mocked transport, not live credentials. Native permission prompts, representative live sites, live-provider acceptance (including Ryot CE), AMO source-package validation and CS-101 forced-termination scratch reclamation/multipart restore remain manual or follow-up gates. PR #33 still requires post-cleanup exact-head CI and authorized squash merge; CS-103 remains separate and no release is certified.
  - [Detailed inspector and triage evidence](research/CS-102_INSPECTOR_UNCERTAIN_TRIAGE.md).
- [x] E4 / CS-103: Reproducible store builds, AMO reviewer source package and permission/privacy audit. On master at `04bfb6c`. Manual E4 gates below remain open.
  - Exact certified implementation HEAD `70231783f8be1be73c446ec56417aacdbded086f`: [Permanent CI](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47437982396), [permanent release audit](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47437982448), [independent verification](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47437982428), [browser journeys](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47437982423), [Trakt Accounts](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47437982398). All five workflows passed. Permanent CI passed Prettier, Oxlint (0 errors, 3 existing warnings), type checking (0 errors/warnings), 1,395/1,395 tests across 88 files, Chrome and Firefox builds, application HTML-sink inspection and web-ext lint (0 errors/notices, 1 existing Svelte compiler warning). Independent verification separately passed 1,329/1,329 existing tests and 66/66 CS-103 acceptance tests. Chromium 7/7, Firefox 4/4 and Trakt Accounts 3/3 passed.
  - Chrome unsigned SHA-256: `75473122a7b65a862b98b811382d8d3f357edc7710c9385a818ecb14890d1372`; Firefox unsigned SHA-256: `df154edb86205826cd42b9aa86a650cbe2e259c9881e6f7b8bba71829730b2a4`; AMO source SHA-256: `0e0eec241988bec8b350d7ae83aef07e151896e14c0f53c4bbb1883c70093ef1`. Both independent clean rebuilds match; extracted AMO source rebuild produces the same Firefox bytes and hash. Extracted ZIP round-trip, zero source-map/dev/test/noncharacter leakage checks, manifest/disclosure audits and both Svelte compiler provenance checks passed. Both release reports exited 0 with zero issues.
  - [Detailed evidence and remaining Manual E4 gates](research/CS-103_STORE_BUILDS_PRIVACY_AUDIT.md). Retain native permission/consent prompts, dated representative live sites, live provider acceptance including Ryot CE, owner AMO identity/store setup and disclosure/reviewer review of the existing Svelte warning, and CS-101 forced-termination scratch reclamation/large multipart restore follow-up. No release or tag is authorized by automated certification.
- [ ] D0: Go/Rust/hybrid standalone desktop capture spike only after E2 and frozen shared schemas.

---

## Post-v1 / v1.0.x hardening and next-generation capabilities

These are separate from the Manual E4 release gate above. Do not tag or publish until
the owner completes that gate. Execution order: CS-104, CS-105, CS-109, CS-106,
CS-108, CS-107, CS-110. Each ticket requires red-first acceptance tests, exact-head
permanent CI, independent verification, and an authorized merge.

### CS-104 — Crash-safe scratch reclamation, multipart restore and destination diagnostics

- [x] **Depends on:** CS-101, CS-102, CS-103.
- **Files:** `src/core/hardening/`, `src/core/export/local-stage.ts`,
  `src/core/export/backup-parts.ts`, ledger startup, SDK destination producers,
  inspector and DiagnosticPanel, both E2 browser harnesses.
- **Contract:** [CS-104 specification](research/CS-104_HARDENING_PARITY.md).
- **Acceptance:** Persist fenced monotonic lease epochs and TTLs before staging; reclaim
  only abandoned owned partitions at startup, including after real process termination.
  Generate bounded multipart archives above 8 MiB, validate the ordered SHA-256 chain
  and restore atomically without active delivery. Record allowlisted destination-stage
  preflight, backoff, account mismatch, HTTP/transport class and settlement evidence.
  Certify real loopback Retry Once and Reading, Anime, Ryot CE and KOSync parity on
  Chromium and Firefox. Preserve all 1,395 baseline tests and 14 browser journeys.

- **Status:** Automated implementation certified; on master at `9d73b71`. Native OS process-kill reclamation remains manual.
- Exact certified implementation HEAD `8676324e04389c8c9f4c3c09e3fce813df1d6a15`: [Permanent CI](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47446096601), [independent verification](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47446096586), [release audit](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47446096481), [real-browser journeys](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47446096477), [Trakt Accounts](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47446096590). All five workflows passed. Permanent CI verified Prettier, Oxlint (0 errors, 3 existing warnings), type checking (0 errors/warnings), 1,425/1,425 tests across 89 files, both production builds, and web-ext lint (0 errors/notices, 1 existing reviewed compiler warning). Independent verification separately certified 1,395 baseline and 30 CS-104 tests (8 scratch, 12 archive, 10 diagnostics). Source diff inspection against the base found no added application HTML sink or literal or escaped noncharacter sentinel.
- Chromium 9/9 and Firefox 6/6 logged journey groups, including both browsers' Hardcover, AniList, KOSync, Ryot CE, Webhook, live single retry and multipart restore; Trakt Accounts 3/3. See [exact browser matrix and residual boundaries](research/CS-104_HARDENING_PARITY.md#automated-certification-2026-12-05). Manual E4 remains independent.

### CS-105 — Local ID graph and offline fuzzy resolution

- [x] **Depends on:** CS-104, CS-102.
- **Contract:** IndexedDB normalized title/alias/year/unit index across all 11 existing ID
  namespaces, bounded deterministic LRU and Unicode-safe exclusive successor bounds.
  Normalize tokens and score using trigram/Jaro-Winkler similarity with stable tie ordering.
  Auto-bind only above a calibrated high-confidence score and runner-up margin; ambiguous
  or missing matches fail closed into triage. User pins win within site and media-kind scope.
- **Acceptance:** Offline lookup with no redundant network requests; pinned lookup under
  5 ms on a documented representative fixture (report distribution and hardware);
  adversarial title/year/unit collisions never silently bind the wrong item. No noncharacter
  range sentinels. Test eviction, Unicode, ties, user correction and cache restart.

- **Automated implementation certification (2026-12-05):** Exact implementation HEAD `36a41170194e87ab37a972e312140b1c0ccbcacd`: [Permanent CI](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47457393543), [independent verification](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47457393515), [release audit](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47457393580), [real-browser journeys](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47457393533), [Trakt Accounts](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47457393586). All five workflows passed. Prettier passed; Oxlint reported 0 errors and 3 existing warnings; type checking reported 0 errors and 0 warnings; 1,438/1,438 unit tests across 90 files (1,425 baseline + 13 acceptance); both production builds and reproducible release audit passed; web-ext lint reported 0 errors and 1 existing warning. Chromium 10/10, Firefox 7/7, Trakt Accounts 3/3. Both browsers exercised offline pin hits and fail-closed ambiguity with no provider search for the fixture identities.
- Static boundary inspection of Confirm.svelte, confirmation.ts, messages.ts, background.ts, message-boundary.ts and the resolver engine, contract and entry point found no literal or escaped noncharacter sentinel or HTML sink. Pin creation is a direct privileged extension-popup operation after a successful confirmation write, not a content-script message endpoint; existing trustedContent and trustedUi checks remain in place. This is a source-level boundary assessment, not a separate adversarial browser penetration test.
- Residual scope: the documented sub-5-ms benchmark has not been measured; pin import/export and unpin exist at the engine API level, without a certified standalone user-facing management or backup journey. Manual E4 remains independent. PR #36 remains draft pending exact-head post-cleanup verification; no tag or publication.

### CS-106 — Live-site adapter canary and extractor fallback

- [x] **Depends on:** CS-105, CS-109.
- **Contract:** Deterministic structured metadata (MediaSession, JSON-LD, OpenGraph),
  versioned DOM selectors, then sanitized URL/document title fallback. Validate identity
  and confidence at every tier; record tier evidence locally. Weekly/manual Playwright
  canary on permitted public pages plus versioned snapshots, deduplicated issue on actual
  selector drift, with exact sanitized differences and no paid infrastructure.
- **Acceptance:** Snapshot replay on every PR; scheduled public canary distinguishes
  access/rate-limit failure from DOM drift, respects site terms, and never transmits
  user browsing URLs, credentials or extension telemetry. No auto-submission to providers.

- **Automated implementation certification (2026-12-05):** Exact implementation HEAD `b28a615cbaf2ddf08445b95d998f4b9863ca0743`: [Permanent CI](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47499901319), [independent verification](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47499901560), [release audit](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47499901331), [real-browser journeys](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47499901327), [Trakt Accounts](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47499901316). All five workflows passed. Prettier passed; Oxlint reported 0 errors and 3 existing warnings; type checking reported 0 errors and 0 warnings; 1,451/1,451 unit tests across 92 files (1,438 post-CS-105 baseline + 10 cascade acceptance + 3 integration); both production builds and reproducible release audit passed; web-ext lint reported 0 errors and 1 existing warning. Chromium 10/10, Firefox 7/7, Trakt Accounts 3/3. The inherited CS-105 offline pin and ambiguity journeys passed in both browsers.
- Static boundary audit: extractor provenance projects only the tier and closed fallback-reason enum; existing trustedContent and trustedUi gates remain in place. The canary is build/test tooling, scheduled weekly or manually dispatched, not a PR trigger. Only the live job has issues: write; contents: read and persist-credentials: false remain in force. The probe uses fixed public pages and bounded navigation, confirms drift twice and deduplicates open issues. No extension runtime telemetry or user browsing data is sent by the canary. Audited implementation files contain no Unicode noncharacters or unsafe HTML sinks.
- Residual scope: live scheduled/manual canary execution and actual external-page availability remain post-merge verification, not a PR gate. Coverage is the shared streaming-adapter path, versioned drift fixture and existing browser journeys; site-specific live selector parity across all adapters is not independently certified. Manual E4 remains independent. PR #38 remains draft pending exact-head post-cleanup CI. No tag or publication.

### CS-107 — Zero-knowledge multi-device ledger synchronization

- [x] **Depends on:** CS-108, CS-104, CS-099.
- **Contract:** Client-side PBKDF2-SHA256 with versioned calibrated work factor or audited
  Argon2id, AES-256-GCM per chunk with unique random 96-bit nonce and authenticated
  version/rotation metadata. Deterministic append-only CRDT/HLC deltas for occurrences,
  ID pins and triage receipts; merge commutatively and idempotently. User-owned private
  Gist, WebDAV or S3-compatible/R2 transport via endpoint approval and optional hosts.
- **Acceptance:** No plaintext payload, keys or provider credentials leave the client.
  Detect corruption, wrong key, replay, rollback and nonce reuse; preserve concurrent
  offline edits and tombstones; never create duplicate destination mutations. Document
  exposed transport metadata, provider limits, recovery and free-tier prerequisites.
  No mandatory developer service or paid recurring infrastructure.

- **Automated combined implementation certification (2026-12-05):** Exact combined implementation HEAD `7616d7979ec8c4fe592a0e9ea65f2bd86b5bd903`: [Permanent CI](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47538311919), [independent verification](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47538312064), [release audit](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47538311913), [real-browser journeys](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47538311993), [Trakt Accounts](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47538311937). All five passed. Prettier passed; Oxlint 0 errors / 3 existing warnings; Svelte check 0/0; 1,497/1,497 unit tests (1,481 baseline + 15 acceptance + 1 history regression); Chrome and Firefox production builds passed; web-ext lint 0 errors / 1 existing warning. Chromium 13/13, Firefox 10/10, Trakt 3/3. Both browsers passed inherited CS-108 durable cooldown/cursor and CS-107 encrypted two-profile convergence and tamper/wrong-passphrase rejection, with inert imports and no replay. Chrome double-build SHA-256 `5feab49c3d0a5f2557ca50069c29739c9b5b0d61323e9c8ad5557825c164ac92`; Firefox double-build and AMO reviewer rebuild SHA-256 `0bf5eee5d11d2329c6a0b0b576fbff998ae7d4b194b3fe752b945a00570cd235`. Release bundle audits reported zero issues.
- **Security:** Static source review of the sync engine, history/state projection, resolver and Options components found no literal or escaped U+FFFF or new HTML/eval sinks. No required manifest changes. Transport requires trusted Options context, explicit endpoint approval and optional host permission; request credentials and passphrase remain transient, not saved to storage. Remote audit projection cannot authorize a receipt change or delivery. Existing Svelte compiler HTML expression is the one reviewed lint exception.
- **Residual scope:** Residual scope: append-only manual synchronization of occurrences, missing pins and advisory triage evidence. Remote tombstones do not delete local records; conflicting pins fail closed rather than overwrite local decisions; triage evidence is not authoritative receipt state. Local projections are not atomic across stores. Live BYO-provider behavior, native permission prompts, key rotation/rollback resistance beyond authenticated envelopes and complete deletion propagation are not independently certified; malicious storage may withhold history. Manual E4 remains independent. No tags or publication.
- Post-cleanup certification and merge remain pending.

### CS-108 — Incremental two-way reconciliation and durable rate scheduling

- [x] **Depends on:** CS-106, CS-105, CS-104.
- **Contract:** Per-provider/account high-water cursors with pagination and overlap
  deduplication; classify local-ahead, remote-ahead and divergent progress/timestamps.
  Merge only strictly monotonic advances; route destructive/divergent changes to triage.
  Persist token-bucket windows, Retry-After deadlines and exponential jitter in IndexedDB;
  alarms wake the scheduler, not replace the durable clock/claim state.
- **Acceptance:** Mocked and loopback adapters cover cursor expiry, account switch,
  rate-limit restart, concurrent workers, uncertain mutations and conflict resolution.
  No full-history polling by default, blind retries, or cross-account writes.

- **Automated implementation certification (2026-12-05):** Exact implementation HEAD `f3c76a9027d972644b6947a648cb0520387dbbb3`: [Permanent CI](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47534882828), [independent verification](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47534882918), [release audit](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47534882866), [real-browser journeys](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47534882848), [Trakt Accounts](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47534883097). All five passed. Prettier passed; Oxlint 0 errors / 3 existing warnings; Svelte check 0/0; 1,481/1,481 unit tests (1,462 baseline + 18 acceptance + 1 rotation regression). Chromium 12/12, Firefox 9/9, Trakt 3/3. Both browsers passed loopback durable Retry-After, reload and read-only AniList cursor evidence. Chrome and Firefox double-build hashes matched, AMO rebuild matched Firefox and release bundle audit reported no issues. Existing trusted UI and account/consent/endpoint gates remain in place. No new required permissions or intentional new HTML sinks.
- **Residual scope:** Scope boundary: AniList rotates a bounded scan of locally known account-bound items, not a server-side delta feed. Conflicts are presented read-only in CS-102; explicit conflict resolution, provider-side delta feeds, other providers and native sleep/permission flows remain follow-up or manual E4. No automatic remote reconciliation mutation is certified.
- Post-cleanup certification and merge remain pending.

### CS-109 — Cross-tab session arbitration and fingerprinting

- [x] **Depends on:** CS-105, CS-104.
- **Contract:** Background-owned arbitration among active watch/read tabs, including
  Picture-in-Picture. Ignore muted ads, previews and idle tabs without cancelling the
  primary session. Canonical media identity plus durable progress/time windows resume
  sessions after refresh, SPA transitions, quality changes and short stalls. Distinguish
  genuine rewatches from scrubbing and debounce rapid chapter/page flips.
- **Acceptance:** Deterministic replay fixtures and both real browsers cover concurrent
  tabs, PiP, reload, SPA, stalls, rewatch and reading skip cases. No duplicate/split
  occurrences in the certified scenarios; do not collapse distinct intentional rewatches.

- **Automated implementation certification (2026-12-05):** Exact implementation HEAD `a2d87e7e09ed55bbb0e6516afa7ee903330e7466`: [Permanent CI](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47501472962), [independent verification](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47501472964), [release audit](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47501472999), [real-browser journeys](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47501472993), [Trakt Accounts](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47501472956). All five workflows passed. Prettier passed; Oxlint reported 0 errors and 3 existing warnings; type checking reported 0 errors and 0 warnings; 1,462/1,462 unit tests across 94 files (1,451 post-CS-106 baseline + 10 arbitration acceptance + 1 reading-debounce regression); both production builds and reproducible release audit passed; web-ext lint reported 0 errors and 1 existing warning. Chromium 11/11, Firefox 8/8, Trakt Accounts 3/3. Both browsers passed the inherited CS-105 offline pin/ambiguity journey and the CS-109 native audible primary/muted secondary and reload deduplication journey.
- Static boundary audit of the arbitration engine, reading test, tracker, messages, background, content entry point and browser workflow found no literal or escaped Unicode noncharacters or unsafe HTML sinks. Existing trustedContent and trustedUi gates remain; focus and audibility use browser tab state. Extraction provenance, ambiguity routing and arbitration evidence coexist after rebase. Both browser runs passed with the virtual audio sink. Suppression reason is a closed enum.
- Residual scope: PiP, explicit rewatch and reading quiet-window behavior have isolated acceptance/regression evidence, not separate end-to-end native browser journeys for every permutation. The reading regression proves persisted quiet gating and one final checkpoint; it does not independently certify every reader adapter or real-world dwell timing. Physical device/browser variations and manual E4 remain independent. CS-106 scheduled live canary execution remains unverified. PR #37 remains draft pending exact-head post-cleanup CI. No tag or publication.

### CS-110 — Supply-chain provenance, SBOM and store preflight

- [x] **Depends on:** CS-107, CS-103.
- **Contract:** SLSA build provenance via GitHub attestation and deterministic CycloneDX
  SBOM for certified Chrome/Firefox ZIPs and AMO reviewer archive; keep byte-for-byte
  rebuild parity. Frozen lockfile, high/critical audit and reviewed license allowlist
  gate before signing. Dry-run CWS/AMO metadata, image/text limits, monotonic versions
  and reviewer notes without publishing.
- **Acceptance:** Verify attestation subject hashes against extracted certified artifacts,
  validate SBOM schema and deterministic output, fail closed on missing evidence or
  audit outage, and keep least-privilege permissions. Store credential use and actual
  publishing remain separate explicit owner-authorized actions.

### R1-B — Local journal bulk preview and reversible actions

- [x] **Contract:** Manual local sessions can be added in bulk only after a preview shows valid
  and invalid rows. Removing a manual session returns the removed row and its position so the
  action can be undone. Restoring a row validates identity, work, edition, date, minutes,
  completion flag and the 5,000-row cap. Deleting a work returns the work, its editions,
  library links, bookmarks, listened chapters, sessions and relationships so the action can be
  undone. Unlinking a relationship returns the edge and its position. Removing an unreferenced
  edition returns the edition and its position. Nothing is sent to a destination.
- **Acceptance:** Preview validates without writing. Bulk commit rejects any invalid row. Remove
  returns the removed row with its index, and restore reinserts it at that index. Work delete
  restores the exact prior state. Relationship unlink reinserts the edge at its index. Restore
  rejects duplicate IDs, duplicate edges and orphaned work references. Edition removal still
  refuses referenced editions, and restore validates conflicts and the work reference.

### R1-B — Undo reading bookmark edit

- [x] **Contract:** Updating an existing reading bookmark returns the prior bookmark and index.
  Undo restores it at that index and rejects a missing row or invalid data. Nothing is sent to a
  destination.
- **Acceptance:** Edit then undo returns the exact prior journal. New bookmarks have no prior
  row. Undo of a missing bookmark fails.

### R1-B — Undo work status change

- [x] **Contract:** Changing work status validates the status and work, and returns the prior
  status. Undo restores it. Nothing is sent to a destination.
- **Acceptance:** Status change then restore returns the exact prior journal. Invalid statuses
  and missing works fail.

### R1-B — Undo edition edit

- [x] **Contract:** Updating an edition returns the prior edition and its index. Undo restores
  it at that index and rejects a missing edition or invalid data. Nothing is sent to a
  destination.
- **Acceptance:** Edit then undo returns the exact prior journal. New editions have no prior
  row. Undo of a missing edition fails.

### R1-B — Undo work metadata edit

- [x] **Contract:** Editing work metadata returns the prior title, creator, edition and note.
  Undo restores those fields and rejects a missing work. Nothing is sent to a destination.
- **Acceptance:** Edit then undo returns the exact prior journal. Invalid or missing works fail.

### R1-B — Undo bulk session commit

- [x] **Contract:** A bulk commit returns the added session IDs. Undo removes only those
  sessions and leaves all other rows intact. Invalid input still commits nothing. Nothing is sent
  to a destination.
- **Acceptance:** Bulk commit then undo returns the exact prior journal. Unknown IDs are ignored.

### R1-B — Undo listened chapter removal

- [x] **Contract:** Removing a listened chapter returns the chapter and its position. Restore
  reinserts it at that position and rejects duplicate IDs or conflicting edition and chapter
  rows. Nothing is sent to a destination.
- **Acceptance:** Remove then restore returns the exact prior journal. Unknown IDs return no
  removed row. Conflicting restores fail.

### R1-E — Undo Library identity unlink

- [x] **Contract:** Unlinking a Library identity returns the link and its position. Restore
  reinserts it at that position and rejects duplicate keys or links whose work or edition no
  longer exists. Nothing is sent to a destination.
- **Acceptance:** Unlink then restore returns the exact prior journal. Unknown keys return no
  removed link. Conflicting or orphaned restores fail.

### R1-E — Undo Library identity link edit

- [x] **Contract:** Saving an existing Library identity link returns the prior link and its
  position. Undo removes the saved link and reinserts the prior link at that position. New links
  have no prior link. Undo rejects a missing link or a prior link whose work or edition no longer
  exists. Nothing is sent to a destination.
- **Acceptance:** Edit then undo returns the exact prior journal. New links have no prior row.
  Undo of a missing link or orphaned prior work fails.

### R1-B — Undo relationship add

- [x] **Contract:** Linking two works returns the added relationship ID. A duplicate relationship
  returns no ID and leaves the journal unchanged. Undo removes only that relationship, and
  unknown IDs are ignored. Nothing is sent to a destination.
- **Acceptance:** Link then undo returns the exact prior journal. Duplicate links add no row.
  Undo keeps all other relationships. Invalid relationships still fail.

### R1-B — Undo manual session add

- [x] **Contract:** Adding one manual session returns its ID. Undo removes only that session and
  ignores unknown IDs. Invalid sessions and the 5,000-row cap still fail. Nothing is sent to a
  destination.
- **Acceptance:** Add then undo returns the exact prior journal. Undo keeps all other sessions.
  Invalid sessions still fail.

### R1-B — Undo work add

- [x] **Contract:** Adding a work returns its ID. Undo removes only that work and ignores unknown
  IDs. Undo refuses when a dependent record references the work. Invalid work details still fail.
  Nothing is sent to a destination.
- **Acceptance:** Add then undo returns the exact prior journal. Undo keeps all other works.
  Undo of a referenced work fails.

### R1-B — Undo audiobook listened chapter add

- [x] **Contract:** Marking an audiobook chapter listened returns the prior chapter and its
  position when it upgrades observed evidence, or no prior chapter when it adds a new row. An
  already confirmed chapter changes nothing and returns no change. Undo restores the prior row
  at its position or removes the new row. Undo rejects a missing upgraded row and ignores an
  unknown new row. Invalid chapters still fail. Nothing is sent to a destination.
- **Acceptance:** Mark then undo returns the exact prior journal. Already confirmed marks have
  no change. Undo of a missing upgraded row fails.

### R1-B — Undo audiobook bookmark save

- [x] **Contract:** Saving an audiobook chapter bookmark and optional seconds bookmark returns
  the prior chapter and seconds rows with their positions. Undo restores edited rows at their
  positions or removes newly added rows. Undo rejects a missing edited row and ignores unknown
  new rows. Invalid input still fails. Nothing is sent to a destination.
- **Acceptance:** Save then undo returns the exact prior journal. New chapter and seconds rows
  are removed on undo. Undo of a missing edited row fails.

### R1-B — Undo reading bookmark removal

- [x] **Contract:** Removing a reading bookmark returns the bookmark and its position. Restore
  reinserts it at that position and rejects duplicate IDs or conflicting edition and unit
  bookmarks. Nothing is sent to a destination.
- **Acceptance:** Remove then restore returns the exact prior journal. Unknown IDs return no
  removed row. Conflicting restores fail.

### R1-H — MyAnimeList export dry run and rollback

- [x] **Contract:** Parse a bounded MyAnimeList XML export into anime and manga entries. A dry
  run reports new and skipped works without writing. Apply adds only previewed works with mapped
  local statuses and no sessions. Rollback removes only works from that import and refuses when
  later records reference them. Nothing is sent to a provider.
- **Acceptance:** Valid XML maps statuses and progress. Invalid exports fail closed. Duplicate
  titles in the same category are skipped. Apply then rollback restores the prior journal.

### R1-A — Destination episode mapping conflict preview

- [x] **Contract:** Preview destination episode mappings without writing or throwing. Report one
  conflict per destination when rules overlap or the rule provider ID differs from the resolved
  identity. Freezing still fails closed on any conflict.
- **Acceptance:** A clean preview equals the frozen units. Conflicting previews return no units
  and list each affected destination once.

### R1-C — Source-specific Vimeo and Twitch resume links

- [x] **Contract:** Safe resume URLs keep only the Vimeo video ID or Twitch VOD ID and a valid
  timestamp. Unrelated query and fragment parameters, other paths and invalid timestamps are
  rejected. No position is translated across sources.
- **Acceptance:** Vimeo and Twitch URLs with extra secrets reduce to the canonical URL with `t`.
  Non-video paths and bad timestamps return no URL.

### R1-E — Undo Library personal detail removal

- [x] **Contract:** Removing personal Library details returns the removed entry and its position.
  Restore reinserts it at that position and rejects duplicate keys, invalid entries or storage
  limits. Unknown keys remove nothing. Nothing is sent to a destination.
- **Acceptance:** Remove then restore returns the exact prior personal entries. Unknown keys return
  no removed entry and leave storage unchanged. Conflicting or invalid restores fail.

### R1-E — Undo Library personal detail clear

- [x] **Contract:** Clearing personal Library details returns the cleared entries in order and
  stores nothing. Undo restores them only when the personal Library is empty, so entries added
  after the clear are not overwritten. Invalid or duplicate snapshots are rejected. Nothing is
  sent to a destination.
- **Acceptance:** Clear then undo returns the exact prior entries. A second undo and an undo after
  a new entry are rejected. An empty clear is a no-op.

### R1-E — Undo Library personal detail edit

- [x] **Contract:** Saving personal Library details returns the prior entry and its position when
  an entry existed, or no prior entry when it is new. Undo restores the prior entry at that
  position or removes the new entry. Undo rejects a missing edited entry and invalid saves. Nothing
  is sent to a destination.
- **Acceptance:** Edit then undo returns the exact prior personal entries. New entries have no
  prior row, so undo removes them. Repeated undo of a new entry leaves storage unchanged. Undo of a
  missing edited entry fails.

### R1-E — Library wishlist status

- [x] **Contract:** Work status supports planned, wishlist, active and finished. Export and
  restore keep the work ID and the wishlist status. Unknown statuses are rejected.
- **Acceptance:** A wishlist work keeps its stable ID through JSON export and restore. Invalid
  status values fail validation.
- **Automated combined implementation certification (2026-12-05):** Exact combined implementation HEAD `9a5c5b66657637c6e5829aabb6e7c2fc11abf859`: [Permanent CI](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47540291477), [independent verification](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47540291556), [release audit](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47540291483), [real-browser journeys](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47540291580), [Trakt Accounts](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47540291506). All five workflows passed. Prettier passed; Oxlint 0 errors / 3 existing warnings; Svelte check 0/0; 1,513/1,513 unit tests (1,497 baseline + 16 CS-110 acceptance); Chrome and Firefox production builds passed; web-ext lint 0 errors / 1 existing warning. Chromium 13/13, Firefox 10/10, Trakt 3/3. Chrome double-build SHA-256 `5feab49c3d0a5f2557ca50069c29739c9b5b0d61323e9c8ad5557825c164ac92`; Firefox double-build and AMO reviewer rebuild SHA-256 `0bf5eee5d11d2329c6a0b0b576fbff998ae7d4b194b3fe752b945a00570cd235`; AMO source archive SHA-256 `544c4fa17724aff534dfb1499f1ba3252b8fb4faa0cf26eeab7ae14619d3010d`. Release bundle audits reported zero issues. SBOM inventory generation ran in the offline release audit; deterministic SBOM, dependency policy, store dry-run and provenance contract acceptance passed in unit tests. The PR audit does not set `RELEASE_POLICY_EVIDENCE`: actual owner-bound store preflight and policy enforcement, production SBOM double-build digest certification, tag-triggered attestation and Manual E4 remain unverified release gates. No owner approval, waiver, release tag or publishing is claimed.

### R1-B — Library and WorkResume undo UI fixes

- [x] **Contract:** Library and WorkResume show at most one undo row at a time. A new mutating
  action, a reopen or a clear replaces any older undo row, so a stale snapshot cannot be applied.
  Each action shows one notice instead of a duplicate notice and undo link. The undo row wraps
  and stacks at narrow widths without horizontal overflow. Nothing is sent to a destination.
- **Acceptance:** Library opens with no stale delete or clear undo; a new save, delete or clear
  replaces the prior undo row. WorkResume captures bookmark and listened changes before any
  clear and keeps one undo row per action. A 360 px viewport shows the undo row without
  horizontal overflow.
- **Verification note (2026-12-24):** Browser check used injected mock `chrome.storage` data and
  seeded entries on the options page, not a loaded extension. Desktop at 1024 px and narrow at
  360 px showed no duplicate notices and no horizontal overflow. `pnpm lint`, `pnpm check`,
  `pnpm test` (177 files, 2,675 tests) and both builds passed at `bebfd16`.

### R1-CI — UI inventory, label and visual acceptance fixes

- [x] **Contract:** The reviewed UI control inventory lists every Svelte component with its current
  source hash, and every listed journey exists in the browser acceptance harness. The Journal bulk
  session textarea has an accessible name. The MAL import card is nested in the existing Journal
  import disclosure so the collapsed Journal screen keeps its reviewed dimensions. Nothing is sent
  to a destination.
- **Acceptance:** `node scripts/ui-control-gate.mjs` passes with TrackerImport listed. UI acceptance
  journeys pass including MAL import preview and rollback. Visual comparison against base
  `7a5111a` passes all 34 screens.
- **Verification note (2026-12-24):** Local Chromium UI acceptance passed 98 of 98 checks including
  `mal-import-preview-rollback`. Local visual comparison against `7a5111a` passed all 34 screens
  with the Journal pixel ratio at most 0.00074. `pnpm lint`, `pnpm check`, `pnpm test` (177 files,
  2,675 tests) and both builds passed. Exact-head GitHub CI is reported separately.

### R1-CI-2 — Hosted acceptance macOS PR queue fix

- [x] **Contract:** Hosted extension acceptance does not fail pull requests when the macOS runner
  is unavailable. The macOS job still runs on master pushes and manual dispatch, where master
  certification requires it. Ubuntu, Windows and Firefox UI jobs still run on pull requests.
- **Acceptance:** Pull request hosted acceptance skips the macOS job and passes on the remaining
  jobs. Master push hosted acceptance still includes the macOS job and its native steps.
- **Verification note (2026-12-24):** Pull request run `51660643661` passed Ubuntu Chromium,
  Windows Chromium and Firefox UI. Its macOS job was cancelled after 15 minutes without starting
  any step. The workflow now skips macOS on pull requests only through the matrix expression,
  because job-level `if` cannot read the matrix context. Certification script tests, UI control
  gate, `pnpm lint`, `pnpm check`, `pnpm build`, `pnpm build:firefox` and `pnpm test` (177 files,
  2,675 tests) passed locally.

### R1-E — Canonical Library work identity across changing provider-ID sets

- [x] **Contract:** A manually linked Library identity resolves provider-ID keys that differ only
  by an added or removed provider ID to the same work and edition. Exact keys win. Conflicting
  IDs, unrelated media kinds, disjoint ID sets and matches to multiple works stay unresolved.
  Source keys are not treated as provider identities. Nothing is sent to a destination.
- **Acceptance:** Parsing rejects malformed, duplicate and unknown-provider keys. A subset or
  superset key resolves to the linked work, while a conflicting or disjoint key returns no link.
  Ambiguous links across two works return no link, and same-work matches resolve consistently.
  Work resume uses the canonical link for retained history rows.
- **Verification note (2026-12-24):** Focused tests passed in `src/core/work-identity.test.ts`
  and `src/core/work-resume.test.ts`. Full local suite passed (182 files, 2,694 tests), with
  `pnpm lint`, `pnpm check`, both builds and the UI control gate clean.

### R1-C — Explicit alternate-source resume mappings

- [x] **Contract:** A work may store explicit alternate-source URLs with a label, media kind and
  resume-time unit. Stored URLs use the same safe resume sanitizer: credentials, unknown query or
  fragment parameters and unsupported protocols are rejected. Resume time is added only when the
  user saves explicit seconds equivalence and the URL supports a timestamp. Mappings are bounded
  and isolated by work. Nothing is sent to a destination.
- **Acceptance:** Saving keeps only sanitized URLs and bounded metadata; malformed stored records
  fail validation. Matching kinds map seconds onto YouTube, Vimeo or Twitch URLs, while `none`
  returns the clean URL and non-matching kinds return no link. Removing a mapping leaves other
  works untouched. WorkResume shows saved alternate sources with safe links.
- **Verification note (2026-12-24):** Focused tests passed in `src/core/alternate-resume.test.ts`.
  WorkResume component hash refreshed in the UI control inventory. Full local suite passed (182
  files, 2,694 tests), with lint, type check, both builds and the UI control gate clean.

### R1-D/J — Provider-specific Trakt rating and favourite operations

- [x] **Contract:** Trakt rating and favourite actions read the connected account values for one
  exact media target, require confirmation and send only the requested mutation. Ratings accept
  integers from 0 to 10; 0 removes a rating. Favourites use the add or remove endpoint. No
  progress, status or history field is sent, and no local rating is uploaded automatically.
  Durable uncertain receipts block replay until the provider is inspected.
- **Acceptance:** Preview matches a target by shared provider IDs, rejects conflicting IDs and
  duplicate rows and validates account and target bounds. Planning returns no mutation for an
  unchanged value and rejects out-of-range ratings. Apply confirms only after readback, keeps a
  transport failure uncertain and blocks a second mutation. Stale previews and changed accounts
  fail before mutation; a missing or expired connection sends nothing.
- **Verification note (2026-12-24):** Focused tests passed in
  `src/core/trakt-account-actions.test.ts` with a mocked Trakt transport and storage. Full local
  suite passed (182 files, 2,694 tests), with lint, type check, both builds and the UI control
  gate clean. No live Trakt account write was made.

### R1-H — Selective journal CSV export

- [x] **Contract:** The private journal can export a selective local CSV. Work identity, editions
  and relationships are included by default; dated sessions, identity links, reading bookmarks and
  listened chapters require the activity option, and private notes require the notes option.
  Formula-looking cells are prefixed to prevent spreadsheet injection. Nothing is sent to a
  destination.
- **Acceptance:** The header and identity rows are always present; activity rows appear only when
  requested. Titles, creators and other text fields escape commas, quotes and formula prefixes.
  Notes stay absent until requested, and empty activity still writes a valid header.
- **Verification note (2026-12-24):** Focused tests passed in `src/core/journal-csv.test.ts`. Full
  local suite passed (182 files, 2,694 tests), with lint, type check, both builds and the UI control
  gate clean.

### R1-I — Interface locale and document accessibility

- [x] **Contract:** The options interface maps supported browser language tags to an English or
  Spanish catalog and falls back to English for unsupported languages. Navigation labels and the
  skip link use the catalog, while every catalog key exists in both locales. Document language and
  direction follow the active locale. English output stays unchanged. Nothing is sent to a
  destination.
- **Acceptance:** Supported Spanish tags select Spanish and other tags fall back to English.
  Translation keeps interpolation, unknown keys return the key and missing locales fall back to
  English. Applying a locale updates `lang` and `dir` without changing English navigation text.
- **Verification note (2026-12-24):** Focused tests passed in `src/ui/i18n.test.ts`. The App
  component hash is refreshed in the UI control inventory. Full local suite passed (182 files,
  2,694 tests), with lint, type check, both builds and the UI control gate clean.

### DEV-02 — Manga distinct page evidence and direct-last-page rejection

- [x] **Contract:** A paged reader reports its explicit page position and total in
  `MediaState.page` and `MediaState.pages`. The tracker keeps a bounded set of distinct pages
  observed in the reading session. A multi-page chapter completes only after at least two
  distinct pages are observed, so opening directly at the last page never completes a chapter.
  A one-page chapter keeps the normal dwell rule, and reading without page evidence keeps the
  existing dwell and progress rule. Nothing is sent to a destination.
- **Acceptance:** MangaDex states keep `page` and `pages` from a valid reader counter. A
  multi-page chapter opened at its last page emits no event after dwell, and emits once a second
  distinct page is observed in the same session. A one-page chapter still completes after dwell.
- **Verification note (2026-12-25):** Focused tests passed in `src/core/tracker.test.ts` and
  `src/connectors/site-connectors.test.ts`. Full local suite, lint, type check, both builds and
  the UI control gate passed.

### DEV-02 — Paged reader counters for book and generic readers

- [x] **Contract:** The generic reading parser reads one explicit page counter from a bounded
  list of counter elements: a validated `data-page-current` and `data-page-total` pair or a full
  counter text such as `Page 3 of 10`, `Pg. 2 / 12` or `5 / 20`. A valid counter adds `page` and
  `pages` to the reading state and supplies `progress` as `page / pages`. A malformed or partial
  counter is ignored, so readers without a valid counter keep scroll progress, no page fields and
  the existing completion rule. Book, AO3 and Royal Road readers keep the same evidence from the
  shared parser. Nothing is sent to a destination.
- **Acceptance:** Generic and book states carry `page`, `pages` and counter-based progress for
  valid counters. Malformed counters and readers without counters keep scroll progress and leave
  `page` and `pages` undefined. The tracker page evidence gate also applies to a paged generic
  reader.
- **Verification note (2026-12-25):** Focused tests passed in
  `src/connectors/generic-reading.test.ts`, `src/connectors/book-template.test.ts`,
  `src/core/tracker.test.ts`, `src/connectors/ao3.test.ts` and
  `src/connectors/royal-road.test.ts`. Full local suite, lint, type check, both builds and the UI
  control gate passed.

### DEV-02 — Explicit reread near-start gate

- [x] **Contract:** A trusted popup reread request for a completed stable-source manga chapter is
  consumed only by a fresh active sample near the start of the chapter, with progress at most
  `0.1`. A sample at the last page or in the middle of the chapter keeps the request pending and
  does not start a new occurrence. The consumed reread still needs normal active dwell and
  progress, keeps the prior record and stays local. Nothing is sent to a destination.
- **Acceptance:** After a reread request, last-page and mid-chapter samples leave the pending
  request in place. A near-start sample consumes it and starts a distinct local occurrence that
  completes only after fresh dwell and progress. Both scroll progress and paged page counters
  obey the gate.
- **Verification note (2026-12-25):** Focused tests passed in `src/core/tracker.test.ts` and
  `src/core/ledger/ledger.test.ts`. Full local suite, lint, type check, both builds and the UI
  control gate passed.

### DEV-02 — Historical canonical MangaDex marker backfill

- [x] **Contract:** Existing completed MangaDex history is indexed into the local canonical
  chapter marker store. Completed, non-cancelled, non-reread occurrences without an
  `alternateRelease` flag provide the broad series/chapter and exact series/chapter/volume
  markers. Started checkpoints, explicit local rereads, cancelled occurrences and alternate
  releases do not become witnesses. Existing markers stay unchanged, and repeated backfill
  adds nothing. Portable imported MangaDex history is indexed in the same import transaction.
  History rows, queue jobs and completion rules for readers without a page counter stay
  unchanged. Nothing is sent to a destination.
- **Acceptance:** Backfill indexes completed history once, fills the missing-volume witness and
  keeps existing markers. A later alternate release of an indexed chapter stays local with
  `alternateRelease: true`, and a missing-volume match enters confirmation. Imported history
  indexes before a later completion. Unrelated readers and ineligible MangaDex occurrences add
  no markers.
- **Verification note (2026-12-25):** Focused tests passed in `src/core/ledger/ledger.test.ts`
  and `src/core/cs-098-ledger.test.ts`. Full local suite, lint, type check, both builds and the
  UI control gate passed.

### R1-CI-3 — Visual regression manual baseline default

- [x] **Contract:** A manual run of PR visual regression no longer needs a pasted baseline SHA.
  The optional `base_sha` input still sets an exact baseline when supplied. When it is empty,
  the workflow resolves the default branch HEAD to a 40-character SHA before checkout. Pull
  request and push baselines stay unchanged. Nothing is sent to a destination.
- **Acceptance:** Pull request and push runs keep their event baseline SHA. A manual run with
  no input resolves the default branch HEAD and rejects a value that is not a 40-character SHA.
- **Verification note (2026-12-25):** Workflow YAML parsed locally; the baseline resolution
  step ran against the repository and resolved a 40-character `master` SHA. No manual GitHub
  run was started from this session.

### CS-111 — Keep History results tied to the current query

- [x] **Acceptance:** While the ledger is pending, do not announce an empty History or expose an older query's row actions. Distinguish committed empty results from unreadable storage. Allow the same request to be retried without touching History or delivery state.
- **Verification:** First-render component test and installed Firefox `E2_JOURNEY=history-query`, including a blocked native IndexedDB read, keyboard filtering/paging, and recovery after an actual transaction abort.

### CS-112 — Resume local video after browser Back

- [x] **Acceptance:** An attested Back/Forward cache restoration resumes the original local occurrence after playing a different video in the same tab, excludes unobserved time and cannot revive a deleted entry. Pending replies and parked rows do not authorize current capture or page actions.
- **Verification:** Tracker/worker regressions, plus `E2_JOURNEY=video-bfcache` using native Firefox host consent and decoded silent loopback video. Chromium, live-site and provider checks remain separate.

### CS-113 — Attest video document identity on Firefox without a sender ID

- [x] **Acceptance:** On a browser without a native sender document ID, real Back resumes the original local occurrence instead of duplicating it. A new activation must prove its random ID through the current top frame, and stale frames or navigation during proof cannot authorize it. Do not change the manifest or override a native ID.
- **Verification:** Worker and content-boundary regressions, plus the installed Firefox Back/Forward journey in a lab-only build with missing sender identity. The exact package independently verifies the native path. Stock Firefox versions without the API remain an acceptance gate.

## Collaborator backlog (opened 2026-12-11)

> **ID clash:** the collaborator tickets below took CS-111 to CS-118 on the
> `feat/cs-115-sites-shelf` branch before master assigned CS-111 to CS-113 to other work.
> In this section the IDs refer to the collaborator tickets; renumber them when merging if
> the owner prefers.

### CS-111 — Open the options page in a full tab

- [x] **Depends on:** nothing · **Est:** 2
- **Goal:** The options page was declared as an embedded `options_ui` without `open_in_tab`, so
  Chrome and Arc rendered it inside a ~400 px dialog on the extensions page. Tabs wrapped onto two
  rows and the history filters stacked, although `App.svelte` already switches to a side rail and
  a one-row filter bar at 760 px and wider. Opening it in its own tab is the whole fix.
- **Files:** `src/entrypoints/options/index.html`,
  `src/entrypoints/options/options-page.test.ts`.
- **Do:** Add `<meta name="manifest.open_in_tab" content="true" />` next to the existing
  `manifest.type` tag. The history-as-table layout first proposed here moves to CS-112, where it
  belongs with the rest of the visual decisions.
- **Acceptance:** `options-page.test.ts` asserts the page is `options_ui` with `open_in_tab`;
  the built Chrome and Firefox manifests both contain `"options_ui": {"open_in_tab": true, ...}`;
  `pnpm test`, `pnpm check` and `pnpm lint` pass.

### CS-112 — Visual design pass on popup and options (design first)

- [ ] **Depends on:** CS-111 · **Est:** 30
- **Goal:** Reduce clutter and strengthen hierarchy across the popup and options surfaces,
  building on the CS-089 Anodized Cover-Tint direction rather than replacing it.
- **Files:** `docs/UI_CRAFT_GUIDE.md`, `docs/design-journey/`, `src/ui/theme.css`,
  `src/entrypoints/popup/*`, `src/entrypoints/options/*`.
- **Do:** Before any code, record the specific complaints (spacing, type scale, competing
  accents, warning banners that sit above content, raw match patterns shown to users) and two or
  three mockups in `docs/design-journey/`, checked against `UI_CRAFT_GUIDE.md`. Include the
  history-as-table layout deferred from CS-111 (title, source, when, status, actions). The collaborator
  and owner pick one direction; only then write the implementation tickets it implies.
- **Acceptance:** A design-journey entry with the chosen direction and its rationale is merged,
  and follow-up implementation tickets with testable acceptance bullets are appended here. No
  production UI code changes under this ticket.

### CS-113 — Reconcile the consolidated audit with what has merged

- [ ] **Depends on:** nothing · **Est:** 6
- **Goal:** `docs/research/CONSOLIDATED_EXTENSION_AUDIT.md` still labels DEF-001 through DEF-028
  "accepted implementation backlog, not shipped fixes", and `ARCHITECTURE.md`,
  `DESKTOP_SCROBBLER.md` and `PLAN.md` repeat that "all follow-up IDs remain open". PRs #22–#29
  and the CS-098–CS-110 commits closed most of them.
- **Files:** `docs/research/CONSOLIDATED_EXTENSION_AUDIT.md`, `docs/ARCHITECTURE.md`,
  `docs/DESKTOP_SCROBBLER.md`, `docs/PLAN.md`, `HUMAN-GATES.md`.
- **Do:** For each DEF, record the merged commit or PR that closed it, or state what remains and
  who owns it (code, or a manual owner gate). Update the header banners in the other docs to
  point at the reconciled status instead of saying everything is open. Do not change code.
- **Acceptance:** Every DEF-001–DEF-028 has a status line with a commit hash, a PR number, or an
  explicit open reason; no doc banner claims all follow-ups are open; `pnpm lint` passes.

### CS-114 — Opt-in "track every site" mode (needs owner decision)

- [ ] **Depends on:** owner approval of the product-rule change · **Est:** 20
- **Goal:** Let a user choose, explicitly, to have the extension watch every site they visit
  instead of granting origins one at a time.
- **Blocker:** AGENTS.md section 2 forbids holding broad `<all_urls>` access by default, and
  ARCHITECTURE.md section 10 calls an actually-granted `<all_urls>` a bug. A user-initiated grant
  is arguably "not by default", but the architecture text must be amended by the owner first.
- **Files:** `AGENTS.md`, `docs/ARCHITECTURE.md` sections 4 and 10, `PRIVACY.md`, `README.md`,
  `src/core/site-toggle.ts`, `src/core/site-registration.ts`, `src/core/blocklist.ts`,
  `src/connectors/index.ts`, `src/entrypoints/options/Sites.svelte`, matching tests.
- **Do:** One switch in Sites requests `*://*/*` through `permissions.request` (already a subset
  of the declared optional pattern, so no manifest change) and registers the content script for
  all origins. In this mode, use video connectors and named site connectors only; do not run the
  generic reading detector on arbitrary pages, since it treats any page with three paragraphs as
  a novel. Ship a default exclusion list (mail, banking, search, localhost) on top of the
  existing blocklist. Turning the switch off unregisters the script and removes the permission.
- **Acceptance:** Fresh install still holds zero host permissions; enabling the mode shows the
  browser's all-sites prompt and denial leaves state unchanged; a plain article page produces no
  event in this mode; a page with a qualifying video produces one; excluded and blocklisted
  origins never receive the content script; disabling removes the permission and the
  registration; privacy docs describe the mode.

### CS-115 — Redesign the Sites tab as a "site shelf"

- [ ] **Depends on:** CS-111 · **Est:** 24
- **Status:** Direction B (three-pane control room) picked by the collaborator and built;
  awaiting owner review. Views pane, site list and detail pane fold from three columns to one
  using a container query. Prototypes and built screenshots are in `docs/design-journey/`.
- **Goal:** The Sites tab is the first screen a new user sees, and today it is a flat 182-row list
  of toggles with raw match patterns (`*://*.youtube.com/*`), connector jargon badges (`site`,
  `generic`), loud red Revoke buttons and a category chip row that wraps. It sits in an 860 px
  column on a wide tab, leaving most of the screen empty. The two-second job of this view is:
  which sites am I tracking, are they working, and how do I add one.
- **Files:** `src/entrypoints/options/Sites.svelte`, `src/entrypoints/options/App.svelte`,
  `src/ui/theme.css`, `src/ui/connector-groups.ts`, `src/ui/cover-tint.ts`,
  `docs/design-journey/`, matching `*.test.ts` files.
- **Design direction (proposal, to be confirmed by the prototype step):**
  - **Your shelf.** Tracked sites become tiles in a responsive grid, not table rows. Each tile has
    a monogram plate tinted with the existing `coverPalette` (same metaphor as the popup hero),
    the bare domain in IBM Plex Mono (`youtube.com`, never the match pattern), and one status line
    with a health dot: emerald "Last scrobble 12m ago", amber "Visited, nothing caught yet"
    (today's "never read", which usually means a broken connector), slate "Not visited yet".
    Pause and Remove move into a quiet overflow menu on the tile; nothing is red until the user
    confirms a removal.
  - **Add a site as a command bar.** One input that accepts a URL or a name, autocompletes
    against the catalog and previews the result before granting: "YouTube: dedicated connector"
    or "example.com: basic video and reading detection".
  - **Discover.** The 182-site catalog becomes a browsable section under the shelf: a sticky
    search plus a segmented category control with counts in a recessed well (no wrapping), and a
    dense grid of small tiles with a toggle each. Replace the `site` / `generic` badges with plain
    support levels ("Full support", "Basic detection"); show match patterns only in a tooltip.
    Per-category "Enable all" moves behind a confirmation that says how many permission prompts
    it will cause.
  - **Use the width.** Let this tab grow to ~1200 px with the grid adding columns, and give
    the empty shelf an inviting first-run state pointing at the command bar and the catalog.
- **Do:** Follow `docs/UI_CRAFT_GUIDE.md` section 3: prototype three structurally distinct
  directions (the shelf above plus two alternatives) in one HTML file under
  `docs/design-journey/`, screenshot them in Chrome, and pick one with the owner before writing
  Svelte. Then implement the chosen direction with the existing theme tokens; no new
  dependencies, fonts already in use only.
- **Acceptance:** A design-journey entry with the three prototypes, screenshots and the chosen
  direction exists. In the built page: no raw match pattern is visible without hovering; tracked
  sites show bare domains and one of the three health states derived from existing `lastRead`
  data; revoking still removes the host permission and the content-script registration; the
  category control never wraps at 1280 px and stays usable at 400 px; every control is keyboard
  reachable with a visible focus ring; existing Sites and site-toggle tests stay green and new
  tests cover the domain formatting and health-state mapping; `pnpm test`, `pnpm check` and
  `pnpm lint` pass.

### CS-116 — History artwork: site badges and opt-in video thumbnails

- [ ] **Depends on:** CS-112 · **Est:** 8
- **Goal:** History rows show a tinted gradient square that says nothing about the item. Show
  where it came from and, when the user allows it, what it was.
- **Files:** `src/entrypoints/options/History.svelte`, `src/ui/cover-tint.ts`,
  `src/entrypoints/options/Preferences.svelte`, matching `*.test.ts` files.
- **Do:** Default: a locally drawn site badge (brand-tinted square with a generic play or page
  glyph, no bundled logos) over the existing cover tint, plus a progress bar on the thumbnail.
  Opt-in only: a Preferences switch "Show video thumbnails" that, for YouTube watch URLs, loads
  `https://i.ytimg.com/vi/<id>/mqdefault.jpg`. The switch text names the destination, because
  loading the image tells that site which video is in the history (AGENTS.md section 2: no
  silent metadata disclosure). Off by default; nothing is fetched while it is off.
- **Acceptance:** With the switch off, rendering History makes no network request and every row
  has a site badge; with it on, YouTube rows render the thumbnail URL built from the video ID
  and other rows keep the badge; a failed image falls back to the badge; tests cover video ID
  extraction from `watch?v=`, `youtu.be/` and `/shorts/` URLs.
- **Status:** Built on `feat/cs-115-sites-shelf` at the collaborator's request; awaiting owner
  review. Two deviations need sign-off. (1) Bundled marks for YouTube, Netflix, Twitch and
  Spotify, drawn locally as SVG paths, because the collaborator asked for real icons; every
  other site gets a category line icon. (2) The one opt-in, "Show video thumbnails and site
  icons", also loads `https://<host>/favicon.ico` for history rows and tracked sites (never for
  untracked catalog rows). History asks once with "Show thumbnails" / "Not now"; Preferences
  holds the switch. History also gained summary tiles, a thumbnail row for unfinished items,
  day-grouped rows and a resume chip. Before release, `PRIVACY.md` must name i.ytimg.com and
  site favicons as opt-in image destinations.

### CS-118 — Reliable site icons without guessing `/favicon.ico`

- [ ] **Depends on:** CS-116 · **Est:** 5
- **Goal:** `/favicon.ico` is missing or answers with HTML on single-page sites (MangaDex,
  Crunchyroll, Webtoons checked 2026-12-29), so those rows fall back to the category icon.
- **Do:** Pick one, owner's call. (a) The content script, already running on tracked sites,
  records the page's declared `link[rel~="icon"]` URL with the capture, and History loads that
  URL under the CS-116 opt-in. Works in Firefox too. (b) Chrome's `favicon` permission and
  `/_favicon/?pageUrl=` serve the browser's own cache with no network request, but this adds a
  permission the release audit pins (`src/core/release/manifest.ts`) and has no Firefox
  equivalent.
- **Acceptance:** A MangaDex history row shows the MangaDex icon with the opt-in on; with it off
  nothing remote loads; a missing icon still falls back to the category glyph.

### CS-117 — Selectable colour palettes with ambient glow and grain

- [ ] **Depends on:** CS-112 · **Est:** 6
- **Goal:** The collaborator wants the UI less flat and wants a choice of palettes. Ship the
  three CS-112 directions as a user setting, with Midnight Plum (the CS-089 identity, deepened)
  as the default so nobody's look changes without asking.
- **Files:** `src/ui/theme.css`, `src/ui/appearance.ts`, `src/entrypoints/options/Preferences.svelte`,
  `tests/browser/ui-control-inventory.json`, matching `*.test.ts` files.
- **Do:** Add a `colorPalette` setting (`plum`, `aurora`, `ember`) applied as `data-palette` on
  the root next to the existing `data-theme`. Each palette has a dark and a light token set.
  Paint soft colour glows and a fine SVG grain on the page canvas behind the panels, never on
  them, and drop both under `forced-colors`. Preferences gets a radio group of palette cards
  that saves on selection. Popup and options both follow the setting.
- **Acceptance:** An unset or invalid palette falls back to Plum and leaves no `data-palette`
  attribute; Aurora and Ember set it; in all six palette and mode combinations body text,
  muted text, links and primary-button text meet WCAG AA 4.5:1 on their backgrounds; the
  Preferences tab renders the three palette choices as one labelled radio group; `pnpm test`,
  `pnpm check` and `pnpm lint` pass.

### CS-119 — Make the glow and grain canvas render byte-identically for visual review

- [ ] **Depends on:** CS-117 · **Est:** 3
- **Goal:** The PR visual comparison approves exact image bytes, but identical builds rendered
  `dark-360-stats.png` two ways on hosted Chromium: four pixels on the anti-aliased corners of
  the nav pills differed by one colour step. The fixed-attachment glow gradients and the
  `mix-blend-mode: overlay` grain on `body::before` are the likely source.
- **Files:** `src/ui/theme.css`, `tests/browser/ui-visual-reviewed-pairs.json`.
- **Do:** Find which of `background-attachment: fixed`, the overlay blend or the grain layer
  causes the jitter, and paint the canvas without it while keeping the look. Re-record the
  reviewed pairs from a fresh CI artifact.
- **Acceptance:** Three consecutive PR visual regression runs of one commit produce identical
  candidate digests for all 34 screens.
