# Changelog

All notable changes to this project are documented in this file. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Fixed & Consolidated (#76–#79)

- **History filters, recovery, and installed capture E2E.** Added debounced History search filters with author/byline matching (`src/core/debounce.ts`, `src/core/history-filters.ts`), cleared stale History load alerts after recovery (`#79`), restored existing tracking when retrying site access (`#76`), selected only the exact staged store archive per store (`#77`), and added installed Chromium/Firefox capture-to-History verification (`#78`).

### Added

- **Podcast progress editing.** Journal podcast controls let a user edit or delete a recorded
  listened segment and clear an episode resume position. Overlapping segments merge after
  edits, changes stay local, explicit finished state remains unchanged, and partial progress
  never auto-completes. See `README.md` and `PRIVACY.md`.
- **Podcast progress export and strict restore.** Journal podcast controls export a local JSON
  file with feed URLs, feed titles, episode GUIDs and titles, resume positions, listened
  segments and explicit finished state. Browser permissions and credentials are excluded.
  Restore previews counts and accepts only the strict export into an empty podcast store
  without provider delivery. See `README.md` and `PRIVACY.md`.
- **Manual podcast feed refresh.** Each stored podcast feed now has a manual refresh action.
  Refresh fetches the stored URL again, adds new episodes by GUID, preserves resume position,
  listened segments and explicit finished state for existing GUIDs, and keeps the bounded
  episode window. No background polling or automatic completion. See `README.md` and
  `PRIVACY.md`.
- **OPML podcast import.** Journal podcast feed controls accept a local OPML subscription
  file with preview. Valid new feed URLs are listed before confirmation; duplicate URLs
  and malformed entries are skipped without changing existing feeds or GUID progress. Only
  confirmed URLs are fetched, within the bounded podcast feed store. See `README.md` and
  `PRIVACY.md`.
- **Podcast feed tracking.** Journal accepts an RSS feed URL and identifies each episode by
  GUID. Each episode keeps a resume position and self-reported listened segments in a bounded
  local store. Episodes remain unfinished until an explicit finished action; partial progress
  never auto-completes. Feed data is fetched only when the user adds the feed, stays local,
  and can be removed. See `README.md` and `PRIVACY.md`.
- **Audiobook chapter progress.** Journal books now track listening by audiobook edition and
  chapter with a chapter bookmark and optional resume position in seconds. A book can be added
  from a connected catalog search or entered manually. Listened chapters record user-confirmed
  or observed coverage; observed listening marks a chapter only when supplied listening time
  covers its length, partial coverage changes nothing, and existing user confirmation is never
  downgraded. Progress never changes work status or logs a session. Listened chapters are
  local, exported only with activity, validated on strict restore and removed with their work.
  See `README.md` and `PRIVACY.md`.
- **Prime Video watch-history import.** History now accepts a user-supplied Prime Video watch-history
  CSV with its nine documented columns. Preview shows valid rows, new rows and skipped malformed
  rows; unknown columns are rejected before any change. Repeated imports are idempotent while
  distinct repeat views stay separate. Imported rows remain local viewing activity in their own
  store, never in verified history, statistics or the delivery queue, and no Prime Video credentials
  or page scraping are used. See `README.md` and `PRIVACY.md`.
- **Guided connector wizard for video and reading sites.** The Sites options wizard now accepts
  one exact origin with a literal path or single trailing `/*` pattern, tests CSS selectors on
  one enabled open tab, previews the cleaned title with chapter number or explicit season and
  episode, and saves a versioned local-only connector. A safe fixture export contains only the
  bounded connector fields, titles and numeric chapter or season and episode values, never the
  page URL, query, fragment, HTML, credentials or page source. Patterns that match no open page
  are refused, and the wizard requests no broad host permission. See `README.md` and
  `PRIVACY.md`.
- **Opt-in provider now playing lifecycle.** A connected destination publishes explicit
  start, pause and stop calls owned by one occurrence only when the user enables "Publish
  now playing" on its Accounts row. Trakt and Simkl implement the calls; completion-only
  sync history stays the default and sends nothing for a destination that has not opted in.
  The core resolves the occurrence once, records a durable pending receipt before every
  dispatch, and never resends a repeated phase or replays an uncertain start. A stop is sent
  at no more than 79% so the provider treats it as a pause; the completion delivery remains
  the only history write. Account changes, disconnects and cancellation never redirect an
  occurrence. See `docs/ARCHITECTURE.md` section 3 and the `now-playing` storage row.
- **Active-tab popup browser journeys and automatic UI/E2E PR runs.** The installed-Chromium
  UI suite now exercises the popup against a real fixture tab. A browser-native action
  popup is not a Playwright page, so the popup document is opened in a tab and only the
  active-tab lookup answers with the real fixture tab identity; every other popup call is
  the installed extension's own code against real browser APIs. One journey clicks "Track
  site" on an ungranted origin and verifies the handoff to the options grant banner and
  its exact `?grant=` pattern. Another seeds a pending local session and occurrence in the
  disposable ledger, then verifies the popup's title-correction cancel, block-title
  confirmation with persisted settings and capture cancellation with the stored cancelled
  occurrence. Hosted extension acceptance, the real-browser journeys and PR visual
  regression now run automatically on every non-draft PR from a person and on master
  pushes, instead of waiting for a `ci:ui` or `ci:full` label; Dependabot PRs skip the
  heavy suites to keep auto-merge fast. The native action-popup window and the native
  per-origin permission prompt remain manual release gates. See
  `docs/testing/DEVELOPER_TEST_LAB.md`.
- **Explicit release dispatch and production configuration preflight.** A tag push now only
  certifies. On merged master, the release workflow takes an explicit dispatch with separate
  opt-ins for a draft, a Chrome submission and a Firefox submission. Store writes run as
  isolated jobs, existing releases are refused, and the downloaded draft is compared byte for
  byte before any store submission. The preflight reports missing release secrets without
  printing values. See `docs/RELEASE_DISPATCH.md` and `docs/testing/PRODUCTION_ACCEPTANCE.md`.
  No live submission or tag was created.
- **Shared connection identity in `src/backends/token-lifecycle.ts`.** `beginConnection`,
  `assertConnection`, `completeConnection` and `clearIfCurrent` bind one authorization attempt,
  and one 401 cleanup, to one connection generation. AniList and Trakt use it; Simkl and MAL
  apply the same guards.
- **Preloaded site catalog expanded from 47 to 84 sites.** New entries in every category:
  video platforms (Twitch, Bilibili, Kick, TikTok, Crackle), movies & TV (Acorn TV, AMC+,
  BritBox, The Criterion Channel, Hoopla, The Roku Channel, Starz, Vudu), anime (AniWave,
  HiAnime, RetroCrush), manga (COMICK, MangaBuddy, MangaGo, MangaKakalot, MangaPill,
  MangaTown), webtoons (Bilibili Comics, Lezhin, Manta, Pocket Comics, Tappytoon, Toomics)
  and books & web novels (FanFiction.net, FictionPress, Inkitt, Kakuyomu, Light Novel World,
  Scribble Hub, Shōsetsuka ni Narō, Wattpad, Wuxiaworld).
- **Preloaded site catalog grows further, to 104 sites.** New entries: Rutube, Odysee
  (video platforms); Fubo, Sling TV, ViX, Curiosity Stream, PBS, MHz Choice, Topic
  (movies & TV); AsianCrush (anime); K Manga, Azuki, MangaFire (manga); Netcomics,
  Piccoma, Delitoon (webtoons); SpaceBattles, Sufficient Velocity, Quotev, Alphapolis
  (books & web novels).
- **Preloaded site catalog expanded to 183 sites.** Third batch: video platforms (Niconico,
  Facebook, Rumble, TED, Coursera, Udemy, Khan Academy, Coub, Brighteon, X, Instagram, VK,
  Odnoklassniki, Kuaishou, iQIYI, Youku, Mango TV); movies & TV (HISTORY Vault, DIRECTV, CBS,
  ABC, NBC, FOX, The CW, MGM+, Samsung TV Plus, Frndly TV, Tastemade, Fandor, SonyLIV,
  Disney+ Hotstar, ZEE5, MX Player, JioCinema, Viaplay, MTV, Discovery, Comedy Central,
  HISTORY, TVer, Rakuten TV, Univision, Telemundo, Cartoon Network, Nickelodeon); anime
  (Gogoanime, OtakuDesu, AnimeGG, AnimeSaturn, ABEMA, GYAO!, d Anime Store); manga (MangaHub,
  MangaBat, ManhuaPlus, MangaIro); webtoons (Webtoon XYZ, Kakao Page, RIDIBOOKS, Toptoon);
  books & web novels (NovelFull, ReadNovelFull, Ranobes, Spirit Fanfiction, NovelHall,
  Munpia, Fimfiction, Scribd, J-Novel Club, Light Novel Pub, NovelCool, Google Books,
  ManyBooks, Smashwords, Standard Ebooks, Rakuten Kobo, Project Gutenberg, GoodNovel, Dreame).
  Sixty-six entries were reachable from the dev network at add time; the rest (VK, iQIYI,
  Youku, Mango TV, Odnoklassniki, Kuaishou, ABEMA, GYAO!, d Anime Store, Project Gutenberg)
  are stable, well-known domains whose hosts geo-block this network, added on name
  recognition alone.
- **The delivery pipeline runs.** A scrobble now goes tracker → resolver → history and the durable
  queue, and the background worker drains immediately after queueing instead of waiting up to five
  minutes for the alarm. Previously nothing called the resolver or the queue, so a connected
  account never received anything and the popup's "Sync now" drained an empty queue.
- **Blocklist**, by page-title substring or by site, checked before the tracker: a blocked page
  opens no session and writes nothing, not even locally. Ported from Pano Scrobbler's block feature
  ([docs/PANO.md](docs/PANO.md)); it controls recording only, and does not mute or skip anything.
- **CSV export** of the local log, next to the JSON backup, for spreadsheets and scripts.
- **Optional AI tie-breaker** (`src/core/resolver/llm.ts` and the options page's "AI match" tab).
  Off by default. It ranks only the candidates a connected service's own search returned, sends the
  cleaned title and the candidate list and nothing else, and its pick is capped below the
  auto-resolve bar so it still appears as a suggestion in the confirmation picker.
- **Book template connector** (`book-template`) covering any page that declares itself a book via
  schema.org `Book` JSON-LD or `og:type=books.book`, with the site list in
  `src/core/book-templates.ts` as data. It is selected by a new document probe in the registry and
  covers Goodreads, The StoryGraph, BookBub, Open Library, Hardcover and LibraryThing.
- `MediaState.creator` (the author or byline a reading page names) and `Backend.needsResolution`
  (optional, `false` only on the webhook) in `src/types.ts`.
- Component tests for the popup. `vitest.config.ts` now compiles `.svelte` files with
  `svelte/compiler` and renders them through `svelte/server`, so a view can be asserted on
  without a DOM, a browser, or any new dependency. The popup itself is split into
  `PopupView.svelte`, which takes all of its state as props, and a thin container that reads
  storage and the active tab.
- Shared design tokens for the popup and options page, with a light and dark palette that
  follows the browser's own preference.
- `tvdb` is now part of the `ResolvedMedia.ids` union in `src/types.ts`. Trakt episode scrobbles
  and Simkl history entries both accept a TVDB id and the code already sent one; the union was
  simply missing it.
- Hash-routed tab bar on the options page, including the stats dashboard, which was previously
  unreachable from the UI.
- Popup queue health: pending and failed counts, the next scheduled retry, and a "Sync now"
  action.
- "Track this site" now says when the permission prompt was denied instead of appearing to do
  nothing.

### Fixed

- **Master certification report after partial reruns.** The reporter now binds each uploaded
  artifact to the attempt of the job that produced it, not to the latest run attempt. A job
  that ran in the latest attempt must present an artifact from that attempt. A job carried
  over from an earlier attempt uses its newest artifact from that attempt. Strict release
  certification still requires fresh artifacts from the latest attempt for every job. A
  regression test covers mixed attempt artifacts and rejects a rerun job that falls back to
  an old attempt.
- **Provider authorization races and rejected-token handling.** A superseded connect, or a
  disconnect during authorization, now rejects with a superseded error and cannot save
  tokens in AniList, Trakt, Simkl and MAL. Trakt and MAL callbacks reject duplicate `code` or
  `state` parameters, and MAL rejects an `error` parameter. MAL refreshes once and retries a
  401 on a progress read or write, clears a rejected token when no refresh token exists, and
  never clears a newer token. Hardcover and KOSync verify credentials before saving one
  connection generation, so a superseded connect or a disconnect cannot overwrite newer
  credentials. Hardcover, KOSync, Ryot and NeoDB clear stored credentials on a rejected
  request only when the stored connection is still the rejected generation, even when the
  credential value is the same. These are unit and fixture checks, not live provider
  acceptance.
- **Nothing called the resolver or the queue.** `handleHeartbeat` recorded every scrobble to local
  history with `status: 'pending'` and stopped there: `resolveEvent` and `enqueue` had no production
  caller, so no service ever received a scrobble, `needs-confirmation` was never produced, and the
  popup's queue summary and "Sync now" had nothing to act on. The heartbeat now resolves the event,
  records it to history, appends it to the durable queue as `queued`, and hands an unresolvable one
  to the local log.
- Nothing used `src/core/id.ts`. The SHA-256 idempotency key that CS-009 wrote and tested was
  imported by no one; the tracker stamped a plain `|`-joined string under a comment promising the
  digest would replace it. Every event now carries the digest.
- `history` was never capped despite the 5000-entry ceiling in ARCHITECTURE.md section 9. Every
  writer goes through `appendHistory`, which drops the oldest entries.
- A delivered event stayed `Queued` in history forever, because the queue never wrote its outcome
  back. History now shows `Sent`, or `Failed` with the error the backend returned.
- The reading connectors reported `progress: 0` on every heartbeat, so the reading rule (30 s of
  dwell and 90% scroll depth) could only ever fire on a chapter change: reading a web novel or a
  fanfic was effectively unscrobbled. Progress is now the share of the page scrolled.
- Royal Road and Archive of Our Own reported the **chapter id** from the URL as the chapter number
  (`1399402`), which would have pushed a user's remote progress to seven figures. Both read the
  number from the page's own heading now, and AO3 also reads its author byline.
- `Retry-After` was read with `Number()` only, so the HTTP-date form RFC 7231 allows was dropped,
  and a 429 could schedule a retry sooner than the normal backoff ladder. It is parsed in one
  place, both forms included, and the queue waits the longer of the two.
- `book-template` returned `null` from every call while CS-054 was checked off against it, and the
  registry test had to list it as unreachable. It parses book metadata and is selectable now.
- The Madara, DooPlay and PsyPlay connectors were written but unreachable: they carry no match
  patterns because the sites running those themes change domain constantly, so nothing could
  select them. They are now selected by the theme's own global object (`wp_manga`, `doo_media`,
  `psy_media` and friends), probed after pattern matching and before the generic fallbacks. Each of
  the three also declines a page that does not carry its global, which is what stops their generic
  fallback from claiming pages the generic connectors own.
- The dynamic streaming connector read the DOM directly and returned a hardcoded placeholder
  title, which crashed its test and produced unusable history entries. It now parses the page's
  own JSON-LD or Open Graph title and returns nothing rather than guessing.
- Three finished connectors (`ao3`, `royal-road`, `dynamic`) were missing from the connector
  registry, so nothing could ever select them: they compiled, passed their own tests, and never
  ran on a page. They are registered now, with `dynamic` last so a specific connector still wins
  an origin both claim.
- Registering `dynamic` exposed why it could not simply be listed. Once it claims an origin the
  generic video connector is never consulted again, and it reported `progress: 0` on every
  heartbeat, which the tracker reads as "nothing is playing". It now reads the page's player
  first and only falls back to identity-only metadata, so its ~275 domains keep scrobbling.
- Fifteen connectors declared `async read()`. The heartbeat host calls `read()` without awaiting
  and forwards a non-null result straight into the tracker, so each of them was sending a
  `Promise` where a `MediaState` belongs and the page silently stopped scrobbling. They are all
  synchronous now, as the `Connector` contract requires.
- Simkl's `base64url` emitted one 6-bit character per input byte, which is not base64: the S256
  PKCE challenge sent to Simkl could never be recomputed from the verifier, so every token
  exchange would have been rejected. Both copies of the encoder now use `btoa`, which is available
  in a service worker.
- `wxt.config.ts` set `targets: ['firefox-mv3']`. That is not a config key, so it was silently
  ignored while implying that the build target came from it; MV3 is now stated as
  `manifestVersion: 3` and the browser comes from the CLI, as it always did.
- `wxt.identity.launchWebAuthFlow` resolves with `undefined` when the user closes the window; the
  AniList, Simkl and MAL connect flows now say so instead of throwing a `TypeError` from `new URL`.
- The cleanup-rule editor previewed its own copy of the rule chain, ignoring disabled rules and
  the empty-result fallback, so it could disagree with what the resolver actually ran.
- Three reading connectors (`asurascans`, `mangadex`, `toonily`) attached a `chapterId` property
  to the `MediaState` they returned through `(state as any)`. `MediaState` never declared it, no
  reader existed anywhere in the extension, and its value was the chapter number
  `readReadingState` had already parsed from the URL into `chapter`. The field, the three private
  functions that produced it, and the assertion that pinned it in place are gone. What remains is
  a contract test: `site-connectors.test.ts` lists the declared `MediaState` fields under
  `satisfies readonly (keyof MediaState)[]` and fails on any property outside that list, so an
  undeclared field cannot be added quietly again.
- The options page reported zero exported scrobbles for every backup file. It was reading
  `backup.history`, a field the export envelope has never had; the count comes from
  `backup.store.history` now.
- Four views (`Sites`, `History`, `Stats`, and the popup container) registered a
  `browser.storage.onChanged` listener inside an `async` `onMount`, which Svelte cannot use as
  cleanup, so the listener survived the component. On the options page the tab switcher remounts
  these on every visit, and the tenth visit to Sites ran ten storage reads per write. Each
  `onMount` is synchronous now and returns `onLocalChange(...)`, a new wrapper in
  `src/core/storage.ts` that owns the `area === 'local'` check and the unsubscribe. The popup also
  gained that area check, which it had skipped.
- The backup import input was hidden with `display: none`, which removes it from the tab order:
  "Import a backup file" could not be reached without a pointer. It now covers its label at
  `opacity: 0`, stays focusable, and the label carries the ring through
  `:has(input:focus-visible)`.
- `theme.css` gave `button`, `input`, `select`, `textarea` and `summary` a `:focus-visible` ring but
  not `a`, and the options tab bar is made entirely of links, so keyboard navigation through the
  only navigation in the product was invisible. Links get the ring too.
- The success badge had no soft background of its own and borrowed `--accent-soft`, so it changed
  hue whenever the accent did. Both palettes define `--ok-soft` now.

### Changed

- `docs/AUDIT.md` rewritten around findings rather than intentions. The previous pass recorded a
  clean bill of health for a delivery path that did not exist, and the file itself carried literal
  escape sequences instead of readable text in places. It now names what was fixed, what is open
  with a ticket, and how each claim can be checked.
- `vitest`'s default 5-second test timeout is raised to 20 seconds. The full suite in parallel has
  taken over five seconds to run `format.test.ts`'s single `toLocaleDateString()` call while the
  ICU locale data loads, failing a test that passes in under a second on its own.
- The PKCE helpers MAL and Simkl had each grown a copy of now live in `src/core/pkce.ts`, and the
  S256 challenge is pinned against the RFC 7636 appendix B vector, so the two implementations
  cannot drift apart again the way they had.
- `docs/CONNECTORS.md` rewritten. Its template did not compile, it promised fixtures that do not
  exist, it described `read()` as receiving a DOM snapshot it never receives, and it omitted the
  step without which a connector never runs at all: it has to be registered in
  `src/connectors/index.ts`.
- `docs/ARCHITECTURE.md` now describes the UI helper layer, the `nextAttemptAt` field the queue
  already writes, and the registry ordering rule that decides which connector claims a page.
- `pnpm check` (`svelte-check`) is part of the definition of done and of the local checks. It
  reported 244 errors and now reports none, so the whole project type-checks, the Svelte views
  included. That gap was where a renamed prop could ship: `pnpm build` compiles the views without
  checking them.
- Every test file now type-checks under the project's `noUncheckedIndexedAccess`, which is why
  they index through `callAt(calls, 0)`-style helpers that throw when a fixture ran out rather than
  reading `undefined` and asserting on it.

- The Madara, DooPlay and PsyPlay connectors read their theme's globals through eight
  `window`-cast-to-`any` accesses, which the compiler could not check: a renamed property compiled
  and failed only at runtime on that theme's page. The shapes those connectors actually read now
  live in `src/connectors/cms-globals.ts`, and the single crossing into `window` sits there with
  its comment. `pageGlobals()` also tolerates a missing `window` instead of throwing a
  `ReferenceError` from inside `read()`.

### Removed

- Stray `src/connectors/index.ts.bak` left in the repository.

## [0.1.0] — 2026-08-26 — "local mode"

First installable release: a complete local scrobble log with zero accounts.

### Added

- Automatic detection of what you watch and read, via runtime-injected connectors with a
  generic video fallback (60-second minimum) and per-origin opt-in site access.
- Session tracking with the 80% completion threshold, one-scrobble-per-session rule,
  backwards-seek safety, and persistence that survives service-worker restarts.
- Local-first event history with idempotency keys, search, pagination, single and bulk delete.
- Popup showing now playing, recent scrobbles, and a "Track this site" toggle.
- Options page listing curated connectors, every granted origin with its last-read timestamp,
  and full export/import of the local store as versioned JSON.
- No telemetry, no analytics, no network calls beyond sites you explicitly connect.
