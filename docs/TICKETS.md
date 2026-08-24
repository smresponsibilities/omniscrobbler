# Tickets — Content Scrobbler

The executable backlog. One ticket per agent session. Check the box in the same commit that
implements it. Anything discovered out of scope is appended at the bottom as a new `CS-xxx`
entry — never fixed inline.

Every ticket is self-contained on purpose: files, contract, and acceptance criteria are stated
so an agent can execute it with no conversation history. Estimates are model requests against
the ~1000/day Ox Alpha budget described in [../AGENTS.md](../AGENTS.md).

Before starting any ticket: read [ARCHITECTURE.md](ARCHITECTURE.md), then read every file the
ticket names, in full.

---

## Phase 0 — Foundation

### CS-001 — Scaffold the extension project
- [ ] **Depends on:** nothing · **Est:** 15
- **Goal:** A WXT + TypeScript + Svelte 5 extension that builds and loads, and nothing more.
- **Files:** `package.json`, `wxt.config.ts`, `tsconfig.json`, `src/entrypoints/background.ts`,
  `src/entrypoints/popup/`, `.gitignore`
- **Do:** `pnpm dlx wxt@latest init` with the svelte-ts template, then delete every demo file,
  counter, and asset it generates. Set the extension name, description, and version `0.0.1`.
  Manifest permissions: `storage`, `alarms`. No host permissions at all yet.
- **Acceptance:** `pnpm build` emits a loadable MV3 bundle in `.output/chrome-mv3`; loading it
  unpacked in Chrome shows an empty popup and no console errors.

### CS-002 — Shared types
- [ ] **Depends on:** CS-001 · **Est:** 10
- **Goal:** The contracts every other ticket depends on.
- **Files:** `src/types.ts`
- **Do:** Transcribe `MediaKind`, `MediaState`, `ScrobbleEvent`, `ResolvedMedia`, `Connector`,
  `Backend` exactly as written in ARCHITECTURE.md section 3. Types only — no logic, no classes.
- **Acceptance:** `pnpm exec tsc --noEmit` passes; no runtime code is emitted from this file.

### CS-003 — Typed storage wrapper
- [ ] **Depends on:** CS-002 · **Est:** 15
- **Goal:** One place that knows the storage key layout, so no other module builds key strings.
- **Files:** `src/core/storage.ts`, `src/core/storage.test.ts`
- **Do:** Export `get<K>(key)`, `set<K>(key, value)`, `update<K>(key, fn)` over
  `browser.storage.local`, keyed by the table in ARCHITECTURE.md section 9, with per-key value
  types. `update` must read-modify-write in one call so concurrent callers do not clobber.
- **Acceptance:** A test with a fake storage backend proves two interleaved `update` calls both
  land. `// ponytail:` comment records the whole-array rewrite ceiling.

### CS-004 — Lint, format, test, CI
- [ ] **Depends on:** CS-001 · **Est:** 10
- **Goal:** The checks that gate every later ticket.
- **Files:** `package.json` scripts, `.oxlintrc.json`, `.prettierrc`, `.github/workflows/ci.yml`
- **Do:** Scripts `lint`, `test`, `build`, `dev`. CI runs `pnpm install --frozen-lockfile`, then
  lint, test, build on pull requests and on pushes to `main`. No release automation yet.
- **Acceptance:** CI passes green on a pull request against an untouched `main`.

### CS-005 — License, README skeleton, contributing note
- [ ] **Depends on:** CS-001 · **Est:** 8
- **Goal:** Make the repository legible to the first outside visitor.
- **Files:** `LICENSE`, `README.md`, `CONTRIBUTING.md`
- **Do:** GPL-3.0 (matching the Pano Scrobbler lineage the project is inspired by). README states
  what it does, what it does not do, install-from-source steps, and the privacy stance from
  AGENTS.md section 2. CONTRIBUTING points at AGENTS.md and TICKETS.md.
- **Acceptance:** README renders with no broken links; the privacy stance is stated in the first
  screen of text.

---

## Phase 1 — Detection

### CS-006 — Connector host content script
- [ ] **Depends on:** CS-002 · **Est:** 20
- **Goal:** The content-script side that runs one connector and heartbeats to the background.
- **Files:** `src/entrypoints/content.ts`, `src/connectors/index.ts`
- **Do:** Pick the first registered connector whose `matches` fits `location.href`, else the
  generic one. Call `read()` every 10 seconds and on `visibilitychange`. Send each non-null
  `MediaState` via `browser.runtime.sendMessage`. Stop the interval when the document is hidden
  for more than 5 minutes. Swallow and log connector exceptions — a broken connector must never
  break the page.
- **Acceptance:** On a page with a playing `<video>`, the background receives a heartbeat every
  10 seconds; throwing from `read()` logs once and does not stop later heartbeats.

### CS-007 — Generic video connector
- [ ] **Depends on:** CS-006 · **Est:** 25
- **Goal:** Detect video playback on any site with an HTML5 player.
- **Files:** `src/connectors/generic-video.ts`, `src/connectors/generic-video.test.ts`,
  `test/fixtures/*.html`
- **Do:** Choose the largest visible `<video>` by rendered area. Read `currentTime`, `duration`,
  `paused`. Title from, in order: JSON-LD (`@type` of `Movie`, `TVEpisode`, `VideoObject`),
  `og:title`, then `document.title`. Extract `season`/`episode` from JSON-LD fields when present.
  Return `null` when there is no video, when `duration` is not finite, or when `duration < 60`.
- **Acceptance:** Fixture tests cover a JSON-LD episode page, an Open Graph movie page, a bare
  `<video>` page, and a live stream with `duration: Infinity` (must return `null`).

### CS-008 — Tracker: sessions and thresholds
- [ ] **Depends on:** CS-003, CS-007 · **Est:** 30
- **Goal:** Turn a heartbeat stream into scrobble decisions. This is the core of the product.
- **Files:** `src/core/tracker.ts`, `src/core/tracker.test.ts`
- **Do:** Implement every rule in ARCHITECTURE.md section 5: 80% threshold, 60-second minimum
  duration, one scrobble per session, title or episode change starts a new session, 5-minute
  abandonment, backwards seeking does not un-scrobble. Session state persists via the storage
  wrapper, never in a module-level variable.
- **Acceptance:** Table-driven tests feed scripted heartbeat arrays and assert the exact
  `ScrobbleEvent` output for: normal completion, seek-to-end, pause and resume across the
  abandonment window, mid-session episode change, and a 45-second clip (no event).

### CS-009 — Idempotency keys
- [ ] **Depends on:** CS-008 · **Est:** 10
- **Goal:** Make duplicate delivery impossible by construction.
- **Files:** `src/core/id.ts`, `src/core/id.test.ts`
- **Do:** Stable hash over `kind | canonicalTitle | season | episode | chapter | UTC day bucket`
  per ARCHITECTURE.md section 6. Use `crypto.subtle.digest` — no hashing dependency.
- **Acceptance:** Same episode twice in one UTC day yields one id; the same episode on the next
  day yields a different id; the test covers the UTC midnight boundary explicitly.

### CS-010 — Background message handling and event store
- [ ] **Depends on:** CS-008, CS-009 · **Est:** 20
- **Goal:** Wire the service worker: receive heartbeats, run the tracker, persist events.
- **Files:** `src/entrypoints/background.ts`
- **Do:** Register the message listener at the top level of the worker so it survives restarts.
  Append produced events to `history` (Phase 1 has no queue yet). Two tabs playing at once resolve
  per ARCHITECTURE.md section 11.
- **Acceptance:** Manually watching 80% of a video adds exactly one entry to `history`; forcing
  the service worker to stop mid-video and resuming does not create a second session.

---

## Phase 2 — Local product

### CS-011 — Popup: now playing and recent
- [ ] **Depends on:** CS-010 · **Est:** 25
- **Goal:** Show the user that the extension is working.
- **Files:** `src/entrypoints/popup/App.svelte`, `src/entrypoints/popup/index.html`
- **Do:** Current session with a progress bar, then the last 10 history entries. Live-update via
  `browser.storage.onChanged`. No settings here — those live in options.
- **Acceptance:** Popup reflects a playing video within one heartbeat and shows history when
  nothing is playing.

### CS-012 — Options page: connectors and permissions
- [ ] **Depends on:** CS-010 · **Est:** 25
- **Goal:** Per-site opt-in, which is the mechanism behind the "no broad host permissions" rule.
- **Files:** `src/entrypoints/options/App.svelte`, `src/core/permissions.ts`
- **Do:** List registered connectors with an enable toggle. Enabling calls
  `browser.permissions.request` for that connector's `matches`; disabling calls `remove`. Show a
  per-connector "last successful read" timestamp so breakage is visible to the user.
- **Acceptance:** A freshly installed extension holds zero host permissions; enabling one
  connector grants exactly that origin; disabling revokes it.

### CS-013 — History view with search and delete
- [ ] **Depends on:** CS-011 · **Est:** 25
- **Goal:** The log is only useful if the user can read and correct it.
- **Files:** `src/entrypoints/options/History.svelte`
- **Do:** Paginated list, substring filter by title, delete one entry, delete all. Deleting is
  local only — it never un-scrobbles a remote service, and the UI must say so.
- **Acceptance:** 1000 seeded entries render without a visible stall; delete-all leaves the store
  in a valid, empty state.

### CS-014 — Export and import
- [ ] **Depends on:** CS-013 · **Est:** 20
- **Goal:** History portability, the pain point RESEARCH.md documents a dozen projects solving.
- **Files:** `src/core/backup.ts`, `src/core/backup.test.ts`, options page button
- **Do:** Export the whole store as one JSON file with a `version` field. Import validates the
  version, then merges by `ScrobbleEvent.id` rather than overwriting.
- **Acceptance:** Export, wipe, import round-trips to an identical store; importing the same file
  twice changes nothing the second time.

### CS-015 — Release v0.1 "local mode"
- [ ] **Depends on:** CS-011 to CS-014 · **Est:** 12
- **Goal:** A tagged, installable build with no accounts anywhere.
- **Files:** `.github/workflows/release.yml`, `CHANGELOG.md`
- **Do:** Tag-triggered workflow that builds and attaches the zip to a GitHub release.
- **Acceptance:** Pushing tag `v0.1.0` produces a downloadable zip that loads unpacked in Chrome.

---

## Phase 3 — First backends

### CS-016 — Backend registry and interface
- [ ] **Depends on:** CS-002 · **Est:** 12
- **Goal:** One list of adapters and one shape they all satisfy.
- **Files:** `src/backends/index.ts`
- **Do:** Static registry plus helpers `connectedBackends()` and `backendsFor(kind)`. No adapter
  implementations in this ticket.
- **Acceptance:** Types compile; `backendsFor('manga')` filters by `supports`.

### CS-017 — Durable queue with backoff
- [ ] **Depends on:** CS-003, CS-016 · **Est:** 30
- **Goal:** Never lose a scrobble. The one unforgivable bug lives here.
- **Files:** `src/core/queue.ts`, `src/core/queue.test.ts`
- **Do:** `enqueue(event)` appends before any network call. `drain()` sends each `queued` event to
  every connected backend supporting its `kind`, recording per-backend outcomes in `delivered`.
  Backoff 1, 2, 4, 8, 16, 32 minutes, capped at 6 attempts, then `status: 'failed'` and kept.
  Honour `Retry-After` on 429; on 401 or 403 mark the backend disconnected instead of retrying.
- **Acceptance:** Simulated-failure tests assert the backoff schedule, that a backend which
  already returned `ok` is never re-sent, and that a failed event is retained rather than dropped.

### CS-018 — Drain scheduling
- [ ] **Depends on:** CS-017 · **Est:** 12
- **Goal:** Drain the queue even though the service worker sleeps.
- **Files:** `src/entrypoints/background.ts`
- **Do:** `browser.alarms` every 5 minutes, plus the `online` event, plus a "sync now" message
  from the popup. Alarm registration at worker top level so it survives restarts.
- **Acceptance:** Queued events deliver after a simulated worker restart with no user interaction.

### CS-019 — Trakt adapter (device code flow)
- [ ] **Depends on:** CS-017 · **Est:** 35
- **Goal:** First real destination, for movies and shows.
- **Files:** `src/backends/trakt.ts`, `src/backends/trakt.test.ts`
- **Do:** Device code flow — the user gets a code and a URL, so no redirect host is needed, which
  is why Trakt is first. Store tokens under `backends:trakt`. Implement `search` and `scrobble`
  using Trakt's scrobble endpoints, sending progress 100 at scrobble time. Refresh the token once
  on 401 before declaring the backend disconnected.
- **Acceptance:** Tests against recorded fixture responses cover happy path, expired token
  refresh, and a 429 with `Retry-After`. Manual: one episode appears in a real Trakt history.

### CS-020 — AniList adapter
- [ ] **Depends on:** CS-017 · **Est:** 35
- **Goal:** Anime and manga destination.
- **Files:** `src/backends/anilist.ts`, `src/backends/anilist.test.ts`
- **Do:** OAuth via `browser.identity.launchWebAuthFlow`. GraphQL `SaveMediaListEntry` for
  progress, `Page(media:)` search for resolution. Batch when several episodes are pending for one
  title so the rate limit is respected.
- **Acceptance:** Fixture tests cover search, progress update, and rate-limit handling. Manual:
  one episode raises the progress of a real AniList entry exactly once.

### CS-021 — Account UI
- [ ] **Depends on:** CS-019, CS-020 · **Est:** 18
- **Goal:** Connect, disconnect, and see the state of each service.
- **Files:** `src/entrypoints/options/Accounts.svelte`
- **Do:** One row per backend: connection state, account name, connect and disconnect buttons,
  last successful delivery time. A disconnected-by-error backend shows why.
- **Acceptance:** Connecting, disconnecting, and reconnecting Trakt works without reloading the
  extension; revoking access remotely surfaces as an error state, not as silent failure.

---

## Phase 4 — Resolution

### CS-022 — Title cleanup rules
- [ ] **Depends on:** CS-002 · **Est:** 20
- **Goal:** Turn a page title into a searchable query.
- **Files:** `src/core/resolver/clean.ts`, `src/core/resolver/clean.test.ts`
- **Do:** Ordered regex replacement list with sane defaults: strip resolutions, release tags,
  `SxxEyy` markers, "watch online" phrasing, site names, bracketed groups, trailing separators.
  Rules are plain data so the user can edit them later.
- **Acceptance:** A fixture table of at least 30 real messy titles collected from the sites named
  in RESEARCH.md maps to the expected clean queries.

### CS-023 — Similarity scoring
- [ ] **Depends on:** CS-022 · **Est:** 18
- **Goal:** Pick the right candidate and know how sure we are.
- **Files:** `src/core/resolver/score.ts`, `src/core/resolver/score.test.ts`
- **Do:** Dice coefficient over bigrams, evaluated against each candidate's title **and** its
  synonyms and alternative romanizations, with a bonus when the year or episode count matches.
  Roughly 20 lines; no string-similarity dependency.
- **Acceptance:** Known-good pairs score above 0.85 and known-bad pairs below it, including a
  romanization case and a same-title-different-year case.

### CS-024 — Resolver pipeline
- [ ] **Depends on:** CS-022, CS-023, CS-019, CS-020 · **Est:** 30
- **Goal:** Assemble cache, alias, cleanup, search, score, decide.
- **Files:** `src/core/resolver/index.ts`, `src/core/resolver/index.test.ts`
- **Do:** The ordered pipeline in ARCHITECTURE.md section 7, first hit wins. Search delegates to
  the connected backend for that `MediaKind`. Below confidence 0.85 the event is stored as
  `needs-confirmation` and never sent.
- **Acceptance:** A cached title performs zero network calls; a low-confidence title produces no
  delivery and one confirmation record.

### CS-025 — Confirmation UI
- [ ] **Depends on:** CS-024, CS-011 · **Est:** 25
- **Goal:** Ask the user once, then never again.
- **Files:** `src/entrypoints/popup/Confirm.svelte`
- **Do:** Show pending low-confidence events with the top candidates and their posters. Choosing
  one writes an alias, resolves the event, and enqueues it. A "not media" option discards the
  event and remembers that decision for that title.
- **Acceptance:** Confirming a title once causes the next occurrence of the same raw title to
  resolve from the alias with no prompt.

### CS-026 — Cleanup rule editor
- [ ] **Depends on:** CS-022, CS-012 · **Est:** 20
- **Goal:** Let power users fix their own edge cases, the way Pano Scrobbler does.
- **Files:** `src/entrypoints/options/Rules.svelte`
- **Do:** List, add, reorder, delete rules, with a live preview against a sample title. Invalid
  regexes are caught and shown inline — never thrown into the tracker.
- **Acceptance:** An invalid regex cannot be saved; a user rule takes effect on the next scrobble
  without an extension reload.

---

## Phase 5 — Reading

### CS-027 — Generic reading connector
- [ ] **Depends on:** CS-006 · **Est:** 30
- **Goal:** Chapter detection on any reader site, without a per-site module.
- **Files:** `src/connectors/generic-reading.ts`, plus tests and HTML fixtures
- **Do:** Identify the main content column by largest text or image block, track scroll depth
  within it, run the ordered chapter regexes from ARCHITECTURE.md section 4 against the URL, then
  fall back to the page heading. Title from Open Graph or breadcrumb, minus the chapter part.
- **Acceptance:** Fixtures for a long-strip webtoon page, a paginated reader, and a text novel
  chapter all yield the correct title and chapter number.

### CS-028 — Reading scrobble rule
- [ ] **Depends on:** CS-027, CS-008 · **Est:** 20
- **Goal:** Decide when a chapter counts as read.
- **Files:** `src/core/tracker.ts` (extend), tests
- **Do:** Scrobble at dwell of at least 30 seconds **and** scroll depth of at least 0.9, or on
  navigation to the next chapter of the same title. Fractional chapters (12.5) must survive the
  whole path from connector to backend.
- **Acceptance:** Scripted heartbeat tests cover fast-scrolling without dwell (no event), slow
  reading to the end (one event), and chapter 12.5 arriving intact.

### CS-029 — Site connectors: MangaDex, Webtoons, Bato.to
- [ ] **Depends on:** CS-027 · **Est:** 30
- **Goal:** Fix what the generic reading connector gets wrong on three high-traffic sites.
- **Files:** `src/connectors/mangadex.ts`, `webtoons.ts`, `batoto.ts`, fixtures
- **Do:** Override only the fields the generic connector gets wrong — ideally a few selectors
  each. MangaDex exposes its title id in the URL; capture it as an id, which skips resolution
  entirely for that site.
- **Acceptance:** Saved fixtures parse correctly for each site; each connector is under ~40 lines.

### CS-030 — Two aggregator connectors
- [ ] **Depends on:** CS-029 · **Est:** 20
- **Goal:** Prove the connector pattern generalises to sites with hostile markup.
- **Files:** two more modules under `src/connectors/`
- **Do:** Pick two aggregator readers with common templates. Document in CONTRIBUTING what made
  them hard, since that becomes the contributor guide for connectors.
- **Acceptance:** Both parse from fixtures; the connector-authoring notes exist in CONTRIBUTING.

### CS-031 — Manga progress via AniList
- [ ] **Depends on:** CS-028, CS-020 · **Est:** 15
- **Goal:** Reading events reach a real backend.
- **Files:** `src/backends/anilist.ts` (extend)
- **Do:** Map chapter progress onto `SaveMediaListEntry` for `MANGA`. Never lower a remote
  progress value that is already higher than the local one.
- **Acceptance:** Reading chapter 5 raises AniList progress to 5; re-reading chapter 3 afterwards
  does not lower it.

---

## Phase 6 — Backend breadth

### CS-032 — Generic webhook adapter
- [ ] **Depends on:** CS-016 · **Est:** 15
- **Goal:** Support every self-hosted tracker without writing an adapter per tracker.
- **Files:** `src/backends/webhook.ts`, tests
- **Do:** User supplies a URL and optional headers. POST the `ScrobbleEvent` as JSON, including
  its id so the receiver can deduplicate. Document the payload shape in README.
- **Acceptance:** A local test server receives a well-formed payload; a 500 response drives the
  normal backoff path.

### CS-033 — Simkl adapter
- [ ] **Depends on:** CS-017 · **Est:** 25
- **Goal:** Second movie and show destination.
- **Files:** `src/backends/simkl.ts`, tests
- **Acceptance:** Fixture-tested search and history add; connects and disconnects from the
  accounts UI.

### CS-034 — MyAnimeList adapter (PKCE)
- [ ] **Depends on:** CS-017 · **Est:** 30
- **Goal:** The most-requested anime and manga destination after AniList.
- **Files:** `src/backends/mal.ts`, tests
- **Do:** OAuth with PKCE — note that MyAnimeList requires the `plain` code challenge method.
- **Acceptance:** Fixture-tested auth exchange and progress update; a token refresh path exists.

### CS-035 — Kitsu adapter
- [ ] **Depends on:** CS-017 · **Est:** 22
- **Files:** `src/backends/kitsu.ts`, tests
- **Acceptance:** Fixture-tested search and library-entry progress update.

### CS-036 — NeoDB adapter
- [ ] **Depends on:** CS-017 · **Est:** 25
- **Goal:** A fully open, federated destination covering every media kind at once.
- **Files:** `src/backends/neodb.ts`, tests
- **Do:** Instance URL is user-supplied, since NeoDB is federated. Map all five `MediaKind`s.
- **Acceptance:** Fixture-tested mark creation against a configured instance URL.

### CS-037 — Fan-out correctness pass
- [ ] **Depends on:** CS-032 to CS-036 · **Est:** 20
- **Goal:** Prove one event reaching six backends behaves under partial failure.
- **Files:** `src/core/queue.test.ts` (extend)
- **Do:** Simulate: backend A succeeds, B returns 429, C returns 401, D times out. Assert that A
  is never re-sent, B backs off, C disconnects, D retries, and no duplicate is created anywhere.
- **Acceptance:** That test passes and is part of CI.

---

## Phase 7 — Polish and release

### CS-038 — Stats dashboard
- [ ] **Depends on:** CS-013 · **Est:** 30
- **Goal:** The Pano Scrobbler charts idea, using local history only.
- **Files:** `src/entrypoints/options/Stats.svelte`
- **Do:** Per-week and per-month counts, top titles, calendar heatmap. Plain SVG rendered from the
  history array — no chart library.
- **Acceptance:** Renders from 5000 seeded events in under 100 ms; contains no network call.

### CS-039 — Firefox build
- [ ] **Depends on:** CS-015 · **Est:** 20
- **Goal:** Ship where the privacy-minded audience actually is.
- **Files:** `wxt.config.ts`, CI matrix
- **Do:** Add the `firefox-mv3` target. Fix API divergences behind small helpers — notably
  `browser.storage.session` availability and the `identity` redirect URL differences.
- **Acceptance:** Both zips build in CI; the extension runs in Firefox Developer Edition with the
  same manual smoke test as Chrome.

### CS-040 — Connector authoring guide
- [ ] **Depends on:** CS-030 · **Est:** 18
- **Goal:** Let contributors add sites without reading the core.
- **Files:** `docs/CONNECTORS.md`, template file
- **Do:** Explain the `Connector` interface, the selector priority order, the fixture-based test
  workflow, and the rule that a connector returns `null` rather than guessing.
- **Acceptance:** Someone who has never seen the repo can add a connector using only this file
  plus the template.

### CS-041 — Store listings and privacy policy
- [ ] **Depends on:** CS-039 · **Est:** 22
- **Goal:** Submission-ready assets for the Chrome Web Store and AMO.
- **Files:** `store/`, `PRIVACY.md`
- **Do:** Icons, screenshots, descriptions, and a privacy policy that states plainly that no data
  leaves the browser except to services the user connected. Justify every requested permission in
  the words the reviewers expect.
- **Acceptance:** Both submission checklists pass a self-review with no missing field.

### CS-042 — Release v1.0
- [ ] **Depends on:** CS-038 to CS-041 · **Est:** 15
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
- [ ] **Depends on:** CS-040 · **Est:** 30
- **Goal:** Ship connectors without shipping an extension update.
- **Do:** Signed JSON connector definitions fetched from a repository the user opts into. Data
  only — no remote code execution, which the store policies forbid anyway.
- **Acceptance:** A connector added to the repository works after a refresh, with no new build.

---

## Discovered later

Append new tickets here as they are found. Keep the same shape: depends on, estimate, goal,
files, do, acceptance.
