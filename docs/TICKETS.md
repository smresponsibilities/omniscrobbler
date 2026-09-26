# Tickets — Content Scrobbler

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
- [ ] **Depends on:** CS-024 · **Est:** 25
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
- [ ] **Depends on:** CS-027 · **Est:** 25
- **Goal:** Cover content types RESEARCH.md shows nobody covers.
- **Acceptance:** Royal Road and Archive of Our Own chapters track correctly from fixtures.

### CS-045 — Community connector repository
- [x] **Depends on:** CS-040 · **Est:** 30
- **Goal:** Ship connectors without shipping an extension update.
- **Do:** Signed JSON connector definitions fetched from a repository the user opts into. Data
  only — no remote code execution, which the store policies forbid anyway.
- **Acceptance:** A connector added to the repository works after a refresh, with no new build.

### CS-052 — Enhanced browser video connector for movie/video sites
- [ ] **Depends on:** CS-046 · **Est:** 25
- **Goal:** Improve the generic video connector's movie detection accuracy for complex SPAs (Netflix, Prime Video, Disney+, Max, Tubi, Pluto TV, Plex) using JSON-LD, OpenGraph, and data-attribute patterns.
- **Files:** `src/connectors/generic-video.ts`, fixtures in `src/connectors/fixtures/`
- **Do:** Add fixture-based tests; extend selectors; add ponytail markers.
- **Reference:** `_ref/web-scrobbler/src/connectors/`
- **Acceptance:** `pnpm test` passes; handles 3+ SPA sites; no unmarked shortcuts.

### CS-053 — Enhanced manga/webtoon CMS template connectors
- [ ] **Depends on:** CS-050 · **Est:** 25
- **Goal:** Extend Madara/MangaStream connectors with Genkan and MangaBooth variants; improve fractional chapter parsing.
- **Files:** `src/connectors/madara.ts`, `src/connectors/mangastream.ts`, `src/core/cms-templates.ts`
- **Do:** Add Genkan template; document patterns; add fixtures; fix any remaining `parseInt`.
- **Reference:** `_ref/pano-scrobbler/` (chapter regex patterns)
- **Acceptance:** Fixtures pass; docs updated; no unmarked shortcuts.

### CS-054 — General book site connector template (Goodreads, BookBub)
- [ ] **Depends on:** CS-002 · **Est:** 20
- **Goal:** Provide a template-based connector for general book tracking sites, similar to CMS templates (madara/dooplay) but targeting book metadata (title, author, ISBN, page/position).
- **Files:** `src/connectors/book-template.ts`, `src/core/book-templates.ts`, fixtures
- **Do:** Define `BookTemplateConfig` interface; implement connector that reads `document.title`, OpenGraph (`og:book`), JSON-LD (`Book` schema), and author/title meta tags; allow community domain list; add `// ponytail:` markers for any shortcuts.
- **Reference:** `_ref/pano-scrobbler/composeApp/src/commonMain/kotlin/com/arn/scrobble/charts/` (book stats patterns), `docs/ARCHITECTURE.md` section 4 (selector priority).
- **Acceptance:** Template parses correctly from 2+ fixture HTML files; `docs/CONNECTORS.md` updated with book template section; no unmarked shortcuts.

### CS-055 — Web novel connector (Royal Road, similar platforms)
- [ ] **Depends on:** CS-054 · **Est:** 25
- **Goal:** Track web novel reading progress from common CMS templates (Royal Road, similar novel platforms) using chapter number extraction from URL/path and scroll-depth progress.
- **Files:** `src/connectors/royal-road.ts`, fixtures, `docs/CONNECTORS.md`
- **Do:** Implement connector matching `*://*.royalroad.com/*` and similar patterns; parse `chapter` from URL segments; use `readReadingState` for scroll depth; add `// ponytail:` markers; add fixtures.
- **Reference:** `_ref/pano-scrobbler/` (reading progress patterns), `docs/ARCHITECTURE.md` section 5 (reading rules), `src/connectors/generic-reading.ts`.
- **Acceptance:** Fixture parses correctly; connector handles chapter progress; test passes.

### CS-056 — Fanfiction/book connector (Archive of Our Own)
- [ ] **Depends on:** CS-054 · **Est:** 20
- **Goal:** Track fanfiction/book reading from AO3-style pages using work/chapter metadata from page title, meta tags, and standard HTML structure.
- **Files:** `src/connectors/ao3.ts`, fixtures, `docs/CONNECTORS.md`
- **Do:** Define `matches` patterns; extract title/author/chapter from DOM; implement `read()`; add fixtures; document in `docs/CONNECTORS.md`.
- **Reference:** `docs/ARCHITECTURE.md` section 4 (selector priority: JSON-LD → OG → visible text).
- **Acceptance:** Fixture parses correctly; connector returns `MediaState` with `kind: 'novel'`; test passes.

---

## Discovered later

Append new tickets here as they are found. Keep the same shape: depends on, estimate, goal,
files, do, acceptance.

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
