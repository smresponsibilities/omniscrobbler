# Competitive and category roadmap

**Current execution ledger (2026-12-09):** [Plan reconciliation and remaining work](PLAN_RECONCILIATION.md)
separates merged foundation, PR #44 implementations, remaining engineering, and manual release gates.

**Current repair specification:** [Consolidated Parts 1–4 audit](research/CONSOLIDATED_EXTENSION_AUDIT.md)
contains DEF-001 through DEF-028, dependencies and historical release gates. The foundation
implementation is merged; use the current execution ledger for remaining work and release evidence.

**Research evidence:** [Source dossier](research/EVIDENCE_DOSSIER.md) and
[verification matrix](research/DESKTOP_VERIFICATION_MATRIX.md). Claims of support require the
corresponding validation gate, not merely a source link.

Research date: 2026-12-04. This supersedes the exclusivity conclusion in RESEARCH.md, not its historical project catalog. Sources are public documentation and listings, not installed-app tests. A missing claim is unknown, not proof a feature is absent. No competitor source code or assets should be copied. Feature parity is a research backlog, not a promise to ship every item.

## Desktop expansion

[Standalone desktop scrobbler](DESKTOP_SCROBBLER.md) extends the original browser roadmap with
Pano-style OS-native capture for compatible music and video apps. Desktop capture is a first-class
product; browser enrichment and cross-source deduplication are separate milestones.

## Product direction

Own the private record of what a person actually consumed, with optional independent destinations. The current five MediaKind values (movie, show, anime, manga, novel), nine adapter registrations and 183 catalog entries are code/catalog scope, not verified production coverage. Treat a course as learning, not a TV show, and an audiobook as spoken audio, not a song. Preserve opt-in permissions, no telemetry, no account requirement and user-controlled export.

## Competitor feature inventory

| Source | Observed features / reference | Roadmap candidate |
| --- | --- | --- |
| [Pano Scrobbler](https://github.com/kawaiiDango/pano-scrobbler) | Metadata edits, cancellation, delayed per-track submission, per-service retries, history edit/delete, charts, periods, import/export, themes, local CSV/JSONL, automation, notifications, tags, random history, collages, source attribution, widgets, digests, Discord presence | Reliable per-session state, editable record and action menu, charts and optional local recaps; native-only controls, social and remote integrations gated |
| [WatchTrail extension](https://chromewebstore.google.com/detail/watchtrail-%E2%80%94-auto-sync-yo/jdjlgjopmfbjfmbjimobegagidfnddcp) | Video/anime/manga sync to MAL and Simkl, threshold and undo, library tabs, filters, ratings/status, seasons and episode checkboxes, absolute episode mapping, link-pattern site creation, resume links, localization | Guided setup, library, episode mapping, connector wizard, resume, export/import; validate Netflix/Prime import advertised in [secondary listing](https://extpose.com/ext/666391/en) before implementation |
| [TMSync](https://github.com/kasusoba/TMSync) | Multi-service streaming sync, custom sites, protects existing progress, confirmation | Connector authoring, destination routing and preview, no regression of remote progress, rewatch policy; verify detailed feature behavior against source before coding |
| [MAL-Sync](https://github.com/MALSync/MALSync) and [release history](https://github.com/MALSync/MALSync/releases) | Multiple trackers, anime and manga, media server support, episode rules, resume UI | Shikimori/MangaBaka feasibility, player and chapter mapping, site fixtures, resume |
| [Tsugi Sync](https://github.com/tsugi-sync/tsugi) | Anime/manga tracking and migration between tracker platforms | Import/export dry run, conflicts and migration preview; never overwrite a remote list silently |
| [Bookmarker](https://github.com/Komak57/Bookmarker) | Automatic local bookmark and episode/chapter tracking | Universal resume, custom media and manual fallback |
| [StoryHoard](https://github.com/Ryuu3rs/storyhoard-extension/releases) | Notes, tags, flags and reader overrides synchronized across devices | Reading collections, per-title overrides, local notes, optional encrypted sync research |
| [Web Scrobbler](https://webscrobbler.com/) | Browser music detection, multiple destinations, now-playing notifications | Music category and ListenBrainz/Last.fm adapter feasibility; use original connectors, do not duplicate mature music coverage without demand |
| [CourseBound](https://chromewebstore.google.com/detail/coursebound-auto-progress/acpmflcgbdfiphdhjmbgnneojhmcgkie) | Automatic course tracking across Udemy, Coursera, YouTube and Skillshare | Course hierarchy, personal progress across providers |
| [Course Tracker for YouTube](https://chromewebstore.google.com/detail/course-tracker-for-youtub/anmcdlnocgkbpnfkcofgbioieinclikk), [TrackMyCourse](https://chromewebstore.google.com/detail/trackmycourse-youtube-pla/eojbembojnleniamokihimgjikmpahin), [Darb](https://chromewebstore.google.com/detail/darb/abfplmdaigobogelhdalmbcmlhdocloj) | Playlist progress, exact resume, remaining time, manual completion, cross-course matching, local sessions and backup | Learning dashboard, lesson deduplication, bookmarks, time left, user-chosen playlists; no fake LMS completion |
| [Audiobookshelf](https://audiobookshelf.org/docs/documentation/introduction/) | Audiobook/podcast server, ebook support, RSS and progress | Spoken audio, explicit endpoint adapter discovery, cross-device resume |
| [Karakeep](https://github.com/karakeep-app/karakeep/releases), [wallabag](https://wallabag.org/) | Read-it-later, reader progress, article archiving | Article completion and optional export; no archiving full text without explicit user action |
| [Yamtrack](https://github.com/FuzzyGrim/Yamtrack), [Floppy](https://github.com/dannyvfilms/Floppy/) | Multi-media journals including games, music, podcasts and books | Import/export bridge, destination-specific capabilities, broader taxonomy |
| [Playnite](https://playnite.link/) | Desktop game library aggregation and playtime | Optional import of user-owned game play history; browser extension cannot observe native games |
| [Scrobble.dev catalog](https://scrobble.dev/projects/) | Cross-domain scrobbling projects, including fitness and board games | Repeat competitor discovery across categories; investigate interoperability rather than claim monopoly |

## Category map and acceptance boundaries

Priority denotes exploration order after reliability work, not implementation status.

| Category | Proposed unit / identity | Completion evidence | Candidate destinations or export | Priority |
| --- | --- | --- | --- | --- |
| Movies, TV, anime, documentaries, short films | film or episode, source and canonical ID | observed playback plus end/threshold | existing video adapters | P0 improve |
| Manga, manhwa, manhua, webtoon, comics, graphic novels | chapter/issue/volume | actual page or scroll progress, independent chapter | existing reading adapters; Comic Vine metadata feasibility | P0 improve |
| Books, light novels, fanfiction, serialized fiction | work/edition/chapter | pages or user-confirmed completion | Hardcover, NeoDB, KOSync; Open Library metadata | P0 improve |
| Courses and tutorials | provider/course/module/lesson; playlist/video | actual watched coverage; exercises manually recorded | local course ledger, CSV/JSON, webhook; xAPI LRS feasibility | P1 |
| Podcasts and radio on demand | feed GUID + episode | listened segments, resume position | Audiobookshelf feasibility; OPML for subscriptions only | P1 |
| Audiobooks and audio dramas | edition + chapter | listened coverage and position | Audiobookshelf, local export | P1 |
| Articles, newsletters, blogs, documentation | canonical URL + revision | foreground reading dwell and depth; explicit finish | wallabag/Karakeep feasibility | P1 |
| PDFs, research papers, textbooks | DOI or user-owned document ID + page | pages visited, manual finish | local JSON/CSV, Zotero export feasibility | P2 |
| Music, albums, concerts, DJ sets | recording ID, track or set | listening time, distinct track transitions | Last.fm, ListenBrainz, Libre.fm feasibility | P2 |
| General online video, talks, lectures, webinars | platform video ID, optional series | played coverage | local ledger, webhook | P1 |
| Livestreams, sports broadcasts, live events | event and time window | attendance duration, no fake 100% | local ledger | P2 |
| Interactive fiction, visual novels, games | title/route/session | user-marked milestones or trusted import | Playnite import, VNDB/IGDB metadata feasibility | P3 |
| Board games, tabletop sessions, offline events | explicit session | manual import only | local ledger | P3 |
| Learning practice, coding exercises, flashcards | exercise ID or session | manual completion or explicit provider API | local learning ledger | P3 |

Do not infer private medical, financial, work, email, chat or other sensitive activity. Do not record ordinary browsing. Exclude DRM circumvention, content downloads, scraping private pages, LMS grades/certificates, and automated quiz answers. No provider API is assumed supported until verified against its documentation, auth requirements and terms. For embedded third-party players, use only explicitly granted origins; no blanket host access.

## Phased roadmap with release gates

### R0. Reliability before parity (P0)

- Durable outbox written before session completion; fault-inject every persistence boundary and recover without duplicate delivery.
- Per-source session IDs, stale heartbeat rejection, restart recovery and explicit rewatch semantics; test two tabs, same URL, back/forward, multiple chapters and playback rate.
- Corrected identity scoped to original title/kind/source/position; correction must not alter subsequent episodes. Show local vs remote correction.
- Actual played intervals or active reading evidence, not position alone; preserve accessibility and legitimate resume/seek.
- Atomic undo and per-destination retry/status; never regress remote progress or route an event to an incompatible destination. Offline resolution retry.
- Privacy review, local quota and retention controls, backup recovery, opt-in origin and permission revocation tests.

Gate: browser worker kill/restart, two tabs, offline, partial service failure, rapid seeking, sequential reading and undo races all verified; Chrome and Firefox tests/builds pass.

### R1. Daily-use parity (P1)

- First-run checklist: local mode, enable site, detect, test completion, optional accounts; denial and retry states.
- Unified library with type/status/source/date filters, search, covers from explicit destination or local fallback, title detail and episode/chapter timeline; continue from last safe URL.
- Record actions: edit title and position, block, cancel, manual completion, undo, retry one destination, inspect why recorded, bulk operations with preview.
- Connector wizard: test URL, match preview, metadata selector fallback, sample fixtures and export, site-level thresholds and destination routing; no arbitrary untrusted code.
- Canonical mapping: absolute/season episodes, specials, fractional chapters, editions, aliases, alternate language titles, confidence and conflict preview.
- Import/migrate: Netflix/Prime user-exported history feasibility, tracker exports, CSV/JSON/JSONL; dedupe dry run, rollback and source provenance.
- Stats: duration vs counts, trends, per-type filters, local weekly recap, reading/listening time, rewatch; accessibility, responsive UI, localization and keyboard actions.
- Evaluate account-specific routing, multiple profiles, optional encrypted export/import, webhooks with test delivery and schema validation. No hosted sync by default.

Gate: fresh profile can complete first local scrobble without documentation; every UI action has failure/empty/loading states; import preview and correction tests.

### R2. Learning category pilot (P1)

- Separate course/lesson identity and media kind, versioned storage migration and capability-based routing. Never send courses to Trakt or AniList.
- Start with user-selected YouTube playlists; add Udemy, Coursera, edX, Skillshare, Khan Academy, freeCodeCamp, MIT OCW, NPTEL/SWAYAM and Moodle only after authorized fixture/real-site verification. Include reading lessons and coding exercises as explicit manual records.
- Distinguish watch evidence, self-reported completion and provider-reported completion. Handle reordered playlists, duplicate lessons, updated curricula, playback speed, exact resume and estimates of time remaining.
- Local course dashboard, lessons/modules, completion and notes with timestamp; export CSV/JSON and optional webhook. Research xAPI/LRS separately; no impersonation of provider credentials or awarding credits.

Gate: one course across 3 sessions, duplicate playlist entries, reordering, partial playback, offline and import/export; verify no false certification claims. At least two validated providers before advertising cross-provider tracking.

### R3. Spoken audio and long-form reading (P1/P2)

- Audio metadata via opt-in player connectors; podcast feed GUID and audiobook edition/chapter IDs, skip/seek evidence, background audio without requiring visible tab.
- Articles: explicit site allowlist and article detection, exclude navigation/search/private pages, stop on hidden tabs; user can disable history by site or title.
- PDFs only through a user-authorized reader path; metadata/DOI and page progress, not collecting document contents.
- Pilot one compatible destination for each category and keep all functionality local without account.

### R4. Broader interoperability (P2/P3)

- Music pilot after demand test; do not displace Web Scrobbler without clear value. Explore Last.fm/ListenBrainz adapter and cross-category identity conflicts.
- Native games, e-readers and external media servers via explicit user import or documented webhook/companion only. A browser extension cannot detect other applications reliably.
- Optional tags, manual milestones, private collections and local annual recap. Social feed, recommendations, forced notifications, native player controls and always-on browser surveillance remain out of scope.
- Publish connector coverage levels: catalogued / fixture tested / live verified / broken / unknown, with last verification date and reproducible fixtures. No unverified coverage claims.

## Wonder-Pill assumption inversions

Adapted from [Wonder-Pill](https://github.com/ara-mkr/Wonder-Pill/blob/main/SKILL.md). This is the written exploration for a concrete roadmap, not the full interactive mind-map exercise. Hard walls: opt-in permissions, local-first, no telemetry or fabricated consumption. Oddity: the same YouTube video can be a course lesson, a song, a podcast clip or entertainment; the URL and file type alone do not determine its meaning.

### 1. The media type is intrinsic (tethered)

Premise: a connector can decide what kind of media a URL contains.
What if the same source could be interpreted differently depending on the person's intent, without duplicate consumption records?
- What if a playlist were a course only after a user assigns it, while the videos retain their own identity? This makes course membership a relation, not an exclusive type.
- What if a podcast video and its audio feed were the same consumed episode? Cross-format deduplication needs evidence, not just title similarity.
- What if uncertain type could remain unknown until the user resolves it? Avoids bogus TV/movie history.
Gut-check: identity and intent matter more than adding connectors.

### 2. Completion is a percentage (tethered)

Premise: 80% or 90% progress means consumption.
What if a scrobble were a claim with evidence and uncertainty, rather than a boolean?
- What if a skipped final 20% of credits were valid but jumping to the end were not? Track observed intervals and configurable exclusions.
- What if revisiting a chapter or replaying a lesson mattered more than first completion? Preserve repeat sessions separately from destination progress.
- What if a provider marked a course complete without evidence that the user understood it? Keep provider claims distinct from observed playback.
Gut-check: define honest semantics and transparent reasons, not a universal threshold.

### 3. Every event needs to leave the browser (tethered)

Premise: a tracker succeeds only by syncing to services.
What if the local journal were the authoritative record and destinations were replaceable projections?
- What if a destination disappeared overnight? Replay the journal into a different service via a preview.
- What if two services disagree about episode numbering? Keep separate mapping rules per destination.
- What if a user wanted to revoke an event before sending? A local-only undo boundary becomes a meaningful contract.
Gut-check: reliable outbox and stable identities are more valuable than adapter count.

### 4. More supported sites means more coverage (tethered)

Premise: site count measures quality.
What if the product competed on the fraction of real consumption correctly recorded rather than advertised domains?
- What if a connector self-reported only locally that it was uncertain or broken? Surface diagnostics without phone-home.
- What if users could share a sanitized selector fixture, never their viewing history? Community maintenance without telemetry.
Gut-check: measurable accuracy and maintainability beat catalog inflation.

### 5. The journal only describes media (feral)

Premise: a history is a list of titles.
What if the journal were a private, user-authored graph of learning and cultural experiences, where a course links to its lecture, paper, podcast and later re-reading?
- What if the user could reconstruct a learning path without revealing any private browsing to a server? Relationships remain local and explicit.
- What if the journal could show what a person returned to after months, without recommending anything? Revisit patterns become useful retrospective evidence.
- What if an exported learning path could be shared without exposing timestamps, URLs or personal notes? A selective disclosure format becomes the design challenge.
Gut-check: value depends on consent and semantic accuracy, not pervasive observation. Keep this exploratory, not a committed feature.

Discarded thread: adding arbitrary browsing history by default. Derivation: invert media-only scope. Flaw: captures unrelated private activity. Judgment: outside explicit consent boundary and unhelpfully turns the problem into generic surveillance rather than opening a distinct consumption workflow. The other speculative branches remain open.

## Verification and maintenance

Every new ticket must name evidence source, target user flow, local-only behavior, identity and migration contract, failure handling, regression tests, and live validation steps. Revisit competitor claims quarterly; distinguish advertised, code inspected and hands-on verified. Never describe this extension as the only product in this market.

## Release readiness checkpoint (2026-12-10)

The two independently green feature branches add durable delivery recovery, atomic cache revision fencing, explicit local manga rereads and canonical release handling, installed browser UI checks and native media recorder gates. See [combined certification](testing/DEVELOPER_TEST_LAB.md#combined-production-certification-2026-12-10). Release readiness is not equivalent to competitive feature completeness.

| Priority | Remaining acceptance or product gap |
| --- | --- |
| P0 | Verify combined master tree with the full six-workflow matrix; certify real store artifacts and manual browser permission/credential flows before tagging. |
| P1 | Exercise all remaining conditional UI controls (18 components lack direct acceptance mappings); extend Firefox behavior coverage beyond current journeys. |
| P1 | Validate actual supported reader sites and real provider accounts with explicit user consent; cover MangaDex alternate releases and reread in installed UI, historical canonical index migration. |
| P1 | Verify actual macOS Music playback and Automation approval, and Windows physical-player reconnect. Universal macOS capture is not promised. |
| P1 | Broader live connector accuracy, source/edition mapping and cross-provider learning remain incremental, evidence-gated work. |
| Release | Publish only after combined CI, manual acceptance and the existing tag/store credential gates. |

The 183-site catalog is not a claim of 183 live-verified connectors. No real provider secrets or private user history belong in CI artifacts.
