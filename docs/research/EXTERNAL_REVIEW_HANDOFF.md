# External web-enabled LLM architecture review handoff

**Current repair specification:** [Consolidated Parts 1–4 audit](CONSOLIDATED_EXTENSION_AUDIT.md)
contains DEF-001 through DEF-028, dependencies and release gates. CS-092 is merged; all
follow-up IDs remain open. Treat earlier descriptions as historical where they conflict.

**Current sequencing:** [Extension-first decisions and external review reconciliation](EXTENSION_FIRST_DECISIONS.md)
controls conflicting roadmap and language proposals. The extension remains pure TypeScript;
desktop Go/Rust selection is deferred until extension reliability and browser gates.

Act as an independent senior systems architect, browser extension security engineer, Rust desktop engineer, database/recovery specialist, media scrobbling researcher and skeptical QA lead. Perform an adversarial evidence-based review, not implementation or a generic brainstorm.

Repository: https://github.com/smresponsibilities/omniscrobbler (default branch master).
Baseline reviewed: 3204a7d9afa3914b647de0fca250e28c36b85410. Read current source and the docs below; distinguish shipped behavior from planned work. If access fails, explicitly identify inaccessible files and review the self-contained summary below. Do not make changes or open PRs.

## Architecture under review

OmniScrobbler is a local-first private journal for everything a user actually watches, reads, listens to and learns. External trackers are optional replaceable projections. The browser extension must work alone, the desktop app must work alone, and paired operation must avoid duplicates. No hosted account, telemetry, broad browsing surveillance, raw audio/screen capture, DRM bypass or automatic private-data uploads.

Current extension: WXT/MV3, TypeScript/Svelte, Chrome and Firefox builds. Origin-specific opt-in dynamic content scripts select DOM/HTML5 video or reading connectors; heartbeat approximately every 10 seconds; background worker tracker decides completion, resolver maps titles to service IDs, history and queue persist in browser.storage.local, alarm drains connected backends, popup/options show status. Five kinds movie/show/anime/manga/novel; 183 catalog entries (not live-verified); nine adapters Trakt, Simkl, AniList, MAL, Kitsu, NeoDB, Hardcover, KOSync and webhook. Current 5,000 history cap, same-day title-derived IDs, single session, non-atomic writes, title-only correction aliases, first resolver priority, backup with full storage, incomplete browser E2E are known gaps. Tests use Vitest and some actual multi-module journeys with simulated storage and external destinations.

Target extension: per-tab/frame/session observations and evidence intervals, stable occurrence IDs, IndexedDB transaction for occurrence + checkpoint + outbox, explicit per-account destination receipts and retry, durable recovery, local history export and migration preview, optional native messaging. No new blanket host access.

Target standalone desktop: Rust/Tokio with windows-rs GSMTC and Linux zbus/MPRIS; Tauri/Svelte GUI, tray, CLI, optional autostart; SQLite ledger and outbox. Pano's GPL-3.0 native components already use Rust with Windows session events and Linux MPRIS; independently implement from platform specs, no copied code. Spotify desktop, Chrome/YouTube, VLC and other players expose only what OS sessions report; extension is optional enrichment, not required for native capture. macOS universal public cross-app capture is unproven. Separate native and browser observations by source/session generation, correlate only with strong evidence and use one destination delivery owner. No assumption that all music, movies or reading are detectable natively.

Shared protocol: versioned JSON Schema candidate, separate work/unit/occurrence/revision/mapping/delivery/edge, stable UUID, timestamps and monotonic durations, observed intervals, optional metadata, source and provenance; bounded native messages, profile pairing, persisted acknowledgement and ownership epoch. Browser-host process may be separate from desktop process; local authenticated/OS-restricted IPC; no arbitrary command execution. IndexedDB for standalone extension, SQLite WAL with reviewed patched engine and one writer for desktop. Atomic ledger/outbox/checkpoint, verify backup/restore, secrets excluded, local portable JSONL/ZIP. Unknown remote outcome is not proof of failure; provider-specific reconciliation/idempotency. User-controlled purge, no automatic migration writes, user-approved typed graph links between documentary/book/research paper/podcast/course.

Expansion: music, general video, podcasts, audiobooks, courses/tutorials, articles, research papers/PDFs, live events; game/manual imports exploratory. Do not equate completion with understanding. First Windows capture proof, Linux capture, reliable ledger, music destinations, desktop UI, optional bridge, category expansion, macOS feasibility. Alternative Go/Wails benchmark, no second native production core. Native support is not shipped yet.

## Required source reading

- https://github.com/smresponsibilities/omniscrobbler/blob/master/docs/ARCHITECTURE.md
- https://github.com/smresponsibilities/omniscrobbler/blob/master/src/types.ts
- https://github.com/smresponsibilities/omniscrobbler/tree/master/src/core
- https://github.com/smresponsibilities/omniscrobbler/tree/master/src/connectors
- https://github.com/smresponsibilities/omniscrobbler/tree/master/src/backends
- https://github.com/smresponsibilities/omniscrobbler/blob/master/docs/DESKTOP_SCROBBLER.md
- https://github.com/smresponsibilities/omniscrobbler/blob/master/docs/LOCAL_LEDGER_AND_GRAPH.md
- https://github.com/smresponsibilities/omniscrobbler/blob/master/docs/STORAGE_RECOVERY_NATIVE.md
- https://github.com/smresponsibilities/omniscrobbler/blob/master/docs/COMPETITIVE_ROADMAP.md
- https://github.com/smresponsibilities/omniscrobbler/blob/master/docs/TESTING_STRATEGY.md
- https://github.com/smresponsibilities/omniscrobbler/blob/master/docs/research/EVIDENCE_DOSSIER.md
- https://github.com/smresponsibilities/omniscrobbler/blob/master/docs/research/DESKTOP_VERIFICATION_MATRIX.md
- https://github.com/smresponsibilities/omniscrobbler/blob/master/docs/research/CROSS_PLATFORM_CONTRACTS.md
- https://github.com/kawaiiDango/pano-scrobbler/tree/cdec4cf988e0eb120e80d31f95a0facd3abb3e31
- https://github.com/kawaiiDango/pano-native-components/tree/62d659c5335a7d7780d7aee7532002e06ff134b8

## Research questions and requested output

1. Verify all important platform, provider and storage assumptions with current primary documentation, pinned source or real reproducible evidence. Compare Pano, Web Scrobbler, MAL-Sync, TMSync, WatchTrail, Rescrobbled, ActivityWatch and any closer projects you discover. Search for contradictory evidence and missed categories; don't assert absence of competitors from search alone.
2. Audit existing source for lost events, wrong metadata, same-day repeat collisions, cross-tab overwrite, confirmation/correction aliases, queue races, cancellation, authentication and secret-bearing exports. Provide exact file/line or commit evidence. Separate proven defects from hypotheses.
3. Review Windows GSMTC, MPRIS, macOS public APIs, Spotify/YouTube/browser limitations, native messaging and OS IPC. Find stronger architectures and libraries, including Rust vs Go. Compare actual API limits, maintenance/licensing and testability; don't infer performance from language.
4. Challenge authority design: single writer, offline pairing, epochs, independent clients, lost peer, conflicting metadata and destination-account switching. Provide crash timelines and invariants. Is there a simpler way to avoid duplicate delivery without blocking offline capture? Explain impossibility of guaranteed exactly-once without remote support.
5. Propose schemas and identity rules, storage and migration, queue semantics, backup encryption/integrity, retention/privacy, graph and category model. Evaluate IndexedDB vs SQLite, SQLite patched runtime, optional shared Rust/WASM core versus independent engines, and alternatives such as event sourcing. Explain tradeoffs rather than reflexively choosing complexity.
6. Review OAuth against RFC 9700 and RFC 8252, provider-specific restrictions, permission minimization, bridge security, malicious input, SSRF, updates, sandboxing, portable archive abuse and licensing. Do not propose bypassing restrictions.
7. Design a comprehensive test plan: unit, contract, cross-language conformance, property-based, fault injection, real browser, real Windows/Linux, external service sandbox, performance and privacy. Mark actual verification versus planned experiments.
8. Return (a) executive verdict, (b) severity-ranked findings with evidence and reproduction, (c) architecture alternatives and recommended minimal design, (d) proposed data/bridge contracts and failure semantics, (e) missing categories/competitors, (f) ordered implementation tickets with measurable acceptance gates, (g) evidence register with direct URLs, dates and limitations, (h) questions that remain unresolved. Include a small diagram and challenge our assumptions. Be skeptical; no invented test runs or inaccessible source claims.

Research broadly, but prioritize primary specs, provider documentation and actual source. Label dates and revisions. Cite every consequential claim; distinguish project-advertised features from verified code or real experiments. If evidence contradicts our docs, say exactly what should change. Do not treat this handoff as authority.
