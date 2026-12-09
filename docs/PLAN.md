# Plan — OmniScrobbler

**Current execution ledger (2026-12-09):** [Plan reconciliation and remaining work](PLAN_RECONCILIATION.md)
separates merged foundation, PR #44 implementations, remaining engineering, and manual release gates.

**Current repair specification:** [Consolidated Parts 1–4 audit](research/CONSOLIDATED_EXTENSION_AUDIT.md)
contains DEF-001 through DEF-028, dependencies and historical release gates. The foundation
implementation is merged; use the current execution ledger for remaining work and release evidence.

**Current sequencing:** [Extension-first decisions and external review reconciliation](research/EXTENSION_FIRST_DECISIONS.md)
controls conflicting roadmap and language proposals. The extension remains pure TypeScript;
desktop Go/Rust selection is deferred until extension reliability and browser gates.

**Independent review:** [Cross-platform contracts and security review](research/CROSS_PLATFORM_CONTRACTS.md)
and [external LLM review handoff](research/EXTERNAL_REVIEW_HANDOFF.md). These identify proposed
changes and unresolved security/architecture questions, not shipped features.

**Research evidence:** [Source dossier](research/EVIDENCE_DOSSIER.md) and
[verification matrix](research/DESKTOP_VERIFICATION_MATRIX.md). Claims of support require the
corresponding validation gate, not merely a source link.

**Current post-foundation roadmap:** [Competitive and category roadmap](COMPETITIVE_ROADMAP.md). Its reliability gates and category pilots supersede the older optional-phase list below.

Sequencing and exit criteria. The executable form of this plan is [TICKETS.md](TICKETS.md);
this file explains why the phases are ordered the way they are, and when to stop.

Read [ARCHITECTURE.md](ARCHITECTURE.md) first for the layers and contracts referenced below.

---

## Local ledger and knowledge graph

See [Local ledger and private knowledge graph](LOCAL_LEDGER_AND_GRAPH.md) for the approved direction
and [Testing strategy](TESTING_STRATEGY.md) for cross-module and browser release gates.
See [Storage, recovery and native companion](STORAGE_RECOVERY_NATIVE.md) for durability, scaling,
backup and the Rust/Go desktop decision. [Standalone desktop scrobbler](DESKTOP_SCROBBLER.md)
is the current desktop product plan: OS-native capture works without the extension; optional pairing
enriches browser media and deduplicates delivery.

## Sequencing principle

Each phase ends with something a user could actually run. No phase exists only to prepare a
later phase. In particular, **Phase 2 ships a useful product with zero accounts connected** — a
private local log of everything you watched and read — so that if the project stalled there it
would still be worth installing.

The older numbered phases below describe the original build sequence. Current work follows
CS-092b, CS-093, CS-094, CS-095, CS-096, CS-097a, E1 and CS-097b/E2, then E3/E4 and D0.
Resolver correctness is now part of E0, not a later feature. Introduce the browser harness and
minimal atomic capture substrate early enough to prove their dependent repairs.

## Budget note

The reference implementation model, Ox Alpha, allows roughly 1000 requests per day. The estimates
below are model requests, not hours; they assume tickets are executed one per session as
described in AGENTS.md. Every phase fits inside a single day of budget with room to spare, so a
phase is the natural unit of "one sitting".

---

## Phase 0 — Foundation (~60 requests)

Repository skeleton, WXT plus TypeScript plus Svelte, the shared types, the storage wrapper,
lint, tests, and CI. No product behaviour.

**Exit criteria:** `pnpm dev` loads an empty extension in Chrome, `pnpm build` produces a
loadable MV3 bundle, `pnpm lint && pnpm test` pass in CI on a pull request.

## Phase 1 — Detection (~120 requests)

The generic video connector, the connector host that runs it on a heartbeat, the tracker with the
threshold rules from ARCHITECTURE.md section 5, and session persistence across service worker
death. Events land in local storage and nowhere else.

**Exit criteria:** watching 80% of any HTML5 video in the browser produces exactly one
`ScrobbleEvent` in storage with the right title, season and episode; killing the service worker
mid-video does not lose the session; the tracker rule tests pass.

## Phase 2 — Local product (~110 requests)

Popup showing what is playing now, history view, portable history export and import (backup v2), options
page with connector toggles and optional host permission requests.

**Exit criteria:** a user can install the extension, watch and read for a week with no account
anywhere, and get a complete, exportable history. This is the first release worth tagging (v0.1,
"local mode").

## Phase 3 — First backends (~150 requests)

The `Backend` interface, the durable queue with backoff, Trakt (device code flow — no redirect
host needed, which is exactly why it goes first) for movies and shows, and AniList (OAuth via
`identity.launchWebAuthFlow`) for anime and manga.

**Exit criteria:** finishing an episode updates Trakt within one drain cycle; airplane mode for an
hour then reconnecting delivers everything queued, once, with no duplicates; revoking a token
badges the icon instead of losing events.

## Phase 4 — Resolution (~160 requests)

The full resolver pipeline: cache, alias map, cleanup rules, backend search, Dice scoring,
confidence threshold, and the confirmation UI in the popup. Plus the user-editable cleanup rule
list.

**Exit criteria:** on a fixture table of at least 30 messy real-world titles, at least 80% resolve
automatically at confidence 0.85 or above with no false positives; everything below threshold
appears in the confirmation queue; confirming once writes an alias and the same title never asks
again.

## Phase 5 — Reading (~140 requests)

The generic reading connector, chapter detection, the reading scrobble rule, and site connectors
for MangaDex, Webtoons, Bato.to and two aggregator-style readers. AniList manga progress updates.

**Exit criteria:** reading a chapter on each of the covered sites updates AniList chapter progress
exactly once, and the generic connector alone handles a site with no dedicated connector.

## Phase 6 — Backend breadth (~150 requests)

Simkl, MyAnimeList (OAuth with PKCE), Kitsu, NeoDB, and a generic webhook adapter that POSTs the
event as JSON — the webhook is what makes every self-hosted tracker in RESEARCH.md a supported
destination without writing an adapter for each.

**Exit criteria:** the same episode fans out to every connected backend, per-backend delivery
state is independently tracked, and one backend failing never blocks or duplicates another.

## Phase 7 — Polish and release (~160 requests)

Stats dashboard (the Pano Scrobbler charts idea: per-week and per-month counts, top titles, a
calendar heatmap), Firefox build, store listing assets, README, contributor guide for writing a
connector, and the Chrome Web Store plus AMO submissions.

**Exit criteria:** v1.0 published on both stores, and a new contributor can add a working site
connector by following CONNECTORS documentation alone.

## Phase 8 — Optional extras (unscheduled)

Only after v1.0 ships, and only if users ask:

- LLM-assisted disambiguation as a tie-breaker over search candidates, using the user's own
  OpenAI-compatible key (Ox Alpha via OpenRouter is the reference configuration). Off by default;
  never on the required path.
- Web novel and fanfiction connectors (Royal Road, Archive of Our Own) — RESEARCH.md shows nobody
  covers these.
- Discord Rich Presence via a native messaging host.
- Community connector repository, so connectors ship without an extension update.
- KOSync-compatible endpoint support, which plugs into the whole e-reader ecosystem.

## What this plan deliberately does not do

- No hosted backend, no accounts of our own, ever.
- No competing with MALSync on anime-streaming site coverage; the differentiator is breadth
  across movies, series, manga, manhwa and novels into many open backends.
- No content playing, downloading, or scraping.
- No recommendation engine, no social feed.
