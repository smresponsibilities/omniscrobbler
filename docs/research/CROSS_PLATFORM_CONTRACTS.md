# Cross-platform contracts and security review

**Current repair specification:** [Consolidated Parts 1–4 audit](CONSOLIDATED_EXTENSION_AUDIT.md)
contains DEF-001 through DEF-028, dependencies and release gates. CS-092 is merged; all
follow-up IDs remain open. Treat earlier descriptions as historical where they conflict.

**Current sequencing:** [Extension-first decisions and external review reconciliation](EXTENSION_FIRST_DECISIONS.md)
controls conflicting roadmap and language proposals. The extension remains pure TypeScript;
desktop Go/Rust selection is deferred until extension reliability and browser gates.

Status: proposed, not implemented. Current browser behavior is documented in [ARCHITECTURE.md](../ARCHITECTURE.md); this document explicitly challenges its legacy decisions. See [desktop roadmap](../DESKTOP_SCROBBLER.md), [ledger](../LOCAL_LEDGER_AND_GRAPH.md), [storage](../STORAGE_RECOVERY_NATIVE.md), and [evidence dossier](EVIDENCE_DOSSIER.md). References reviewed 2026-12-04.

## Existing implementation versus proposed architecture

The current WXT/MV3 TypeScript/Svelte extension has a permission-gated content script, connector registry, heartbeat tracker, resolver, local history, queue, nine backend adapter registrations and popup/options. Five kinds exist in types: movie, show, anime, manga, novel. The 183-site catalog is not a live compatibility guarantee. Current history is capped at 5,000, event IDs collapse same-day repeats, a single persisted session can be displaced by other playback, and separate storage writes leave crash windows. Current backup exports the complete store, including credentials if present. Current tests are predominantly isolated or mocked; cross-module journeys now cover capture, queue, backup and replay. No Rust desktop implementation, music capture, transactional IndexedDB ledger, knowledge graph or migration UI exists yet.

## Shared protocol proposal

Keep the web capture logic in TypeScript and native capture in Rust. Use a versioned wire contract rather than rewriting both engines into one language. JSON Schema Draft 2020-12 is a candidate for checked-in schemas and generated/validated TS and Rust types. Shared test vectors must run identically on both runtimes. Start with explicit integer milliseconds, finite bounded values, UTC timestamp plus monotonic durations (never compare monotonic clocks across processes), source-specific sequence and session generation. Unknown metadata remains absent, not guessed. A new major protocol version must fail safely; additive fields are only ignored when explicitly declared safe by the version contract.

| Record | Proposed purpose |
| --- | --- |
| Observation | Capture source, approved app/origin, session generation, sequence, local timing, position, playback state, metadata provenance |
| Work / unit | Stable local identity independent of provider, content category, edition/episode/chapter/lesson |
| Occurrence | Stable random UUID (v4 preferred for opaque ID, evaluate v7 for index locality), actual consumption evidence and original time |
| Revision | User correction preserving occurrence ID and audit lineage, with explicit purge |
| Mapping | Provider, account/instance, work/unit identity, confidence and source |
| Delivery | Occurrence revision, destination account, desired action, attempt/receipt and uncertain outcome |
| Relationship | User-authored or approved typed edge, local IDs, optional note |
| Bridge frame | Protocol version, message ID, pairing identity, ownership epoch, operation, bounded payload |

Use JSON-safe numeric limits and strings for identifiers that exceed JS safe integer range. Use canonical JSON only where necessary for cross-language integrity checks, with test vectors; a checksum detects accidental corruption, not authenticity. An archive signature or authenticated encryption is a separate protection. Never derive occurrence ID from title, day or provider ID. Separate transport duplicate (same message ID), observation duplicate (same session sequence), logical repeat (new occurrence), and destination duplicate (same operation key). Treat stale sequences, unknown sessions and malformed timestamps as explicit test cases.

## Native bridge and ownership

Browser content scripts cannot talk directly to a native host. The privileged extension worker must validate the browser-supplied sender and granted origin, then validate and minimize payload. Native host manifest allowlists exact installed extension IDs; browser-specific formats differ. Browser native messaging launches host processes; use a small host shim connected to the single-user desktop process over OS-restricted IPC, or a reviewed single-process lifecycle design. Do not assume the long-lived UI and browser-launched host are the same process. Verify host identity and local peer credentials, pair explicitly, isolate browser profiles, deny arbitrary shell/file/network commands, cap frames and queue memory.

Proposed operations: hello/capability negotiation, pair/unpair, submit observations, acknowledge committed records, query reconciliation cursor, explicit ownership transfer, pause/resume. No credentials or full browsing history traverse the bridge. Desktop-only and extension-only modes remain first-class. Paired modes assign one delivery owner per destination account and source scope, fenced by an epoch. A stale peer must not send remote mutations. An offline paired extension may save observations but must hold delivery until reconciliation; availability versus duplicate prevention is a deliberate tradeoff. Avoid automatic ownership takeover after a timeout. Define user-driven recovery when the authoritative peer has been lost.

## Persistence and failure semantics

An occurrence, relevant checkpoint and outbox operation should commit atomically in IndexedDB or SQLite. A successful IDB request is not transaction completion; wait for complete, evaluate strict durability on supported browsers, and do not claim that power-loss safety is guaranteed. SQLite transaction settings and runtime version require verification, including the 2026 WAL-reset fix. For each destination use independent retry and receipt records, not shared attempt counters. Persist request intent before network activity; if a remote accepted the request before a timeout, exactly-once delivery cannot be guaranteed without provider idempotency or reconciliation. Mark unknown outcomes and pause blind retries where duplicates are harmful. Deletion cancels unsent operations and removes graph edges in the same local transaction; already delivered remote records require separate explicit action.

## Authentication threat review

The historical architecture describes AniList implicit grant, MAL plain PKCE, Kitsu password grant, NeoDB OOB and a distributed Trakt client secret. These are descriptions of current design, not endorsements or proof of present provider support. RFC 9700 requires public-client PKCE, discourages implicit issuance, and prohibits resource owner password credentials grant. RFC 8252 recommends native external-browser authorization rather than embedded credential capture. Revalidate each provider's supported authorization, redirect registration, refresh/revocation and terms before extending or porting any adapter. A public-client embedded secret is not confidential. If only an unsafe legacy flow is offered, do not build a new equivalent by default: document the limitation, seek provider-supported alternatives, and keep local-only mode usable. No silent collection of passwords, tokens, OAuth codes or API credentials in logs/backups. Existing implementations require a dedicated migration/security ticket, not a documentation-only claim of remediation.

Threats to test: malicious DOM metadata, content-script spoofing, oversized native frames, cross-profile replay, hostile backup, tampered update, path traversal, SSRF via configured self-hosted URL or webhook, leaked auth callback, destination-account switch and stored-token export. Require explicit destination origin, HTTPS by default, clear consent for local private endpoints, redirect policy and bounded request size/time. No arbitrary remote URLs from a content script can instruct the privileged worker or host to fetch data.

## Knowledge graph and metadata

Use indexed relational edges rather than mandatory graph database or vector embeddings. W3C PROV offers a vocabulary for provenance; use its concepts as inspiration, not a claim of RDF conformance. Separate work, edition, unit, occurrence and provider mapping. Link a documentary/book/paper/podcast/course by user-approved relationships. Exact DOI or provider ID is evidence, not proof all editions or versions are identical. Private notes and source URLs are excluded from safe sharing by default. No raw audio fingerprinting, microphone capture, screenshot or broad activity tracking is necessary for the MVP. Any later fingerprint feature needs explicit permission, separate threat review and legal/provider-policy review.

## Additional evidence register

| ID | Reference | Design consequence |
| --- | --- | --- |
| X01 | [RFC 9700 OAuth security BCP](https://www.rfc-editor.org/rfc/rfc9700.html) | Audit legacy flows, PKCE and token leakage; do not add password grant |
| X02 | [RFC 8252 OAuth native apps](https://www.rfc-editor.org/rfc/rfc8252.html) | External user agent and registered redirect |
| X03 | [RFC 9562 UUIDs](https://www.rfc-editor.org/rfc/rfc9562.html) | Stable opaque identity; review v7 timestamp disclosure |
| X04 | [RFC 8785 JSON canonicalization](https://www.rfc-editor.org/rfc/rfc8785.html) | Cross-language checksum test vectors where needed |
| X05 | [JSON Schema 2020-12](https://json-schema.org/draft/2020-12/) | Versioned contract and input validation |
| X06 | [Chrome message passing](https://developer.chrome.com/docs/extensions/develop/concepts/messaging) | Treat content scripts as untrusted |
| X07 | [Chrome extension security](https://developer.chrome.com/docs/extensions/develop/security-privacy/stay-secure) | Privileged worker boundaries and CSP |
| X08 | [Chrome native messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging) | Host lifecycle, framing and sender validation |
| X09 | [MDN native messaging](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/Native_messaging) | Browser-specific manifest and transport |
| X10 | [IDB transaction complete](https://developer.mozilla.org/en-US/docs/Web/API/IDBTransaction/complete_event) | Acknowledge only after transaction completion |
| X11 | [IDB durability](https://developer.mozilla.org/en-US/docs/Web/API/IDBTransaction/durability) | Evaluate strict mode; distinguish crash and power loss |
| X12 | [IDB transaction API](https://developer.mozilla.org/en-US/docs/Web/API/IDBDatabase/transaction) | Scoped atomic object stores |
| X13 | [Using IndexedDB](https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API/Using_IndexedDB) | Handle upgrade, shutdown, abort and blocked connections |
| X14 | [SQLite 3.51.3 release](https://www.sqlite.org/releaselog/3_51_3.html) | Verify patched bundled engine |
| X15 | [SQLite WAL](https://www.sqlite.org/wal.html) | Backports and checkpoint behavior; not a backup |
| X16 | [W3C PROV-O](https://www.w3.org/TR/prov-o/) | Provenance inspiration for links and revisions |
| X17 | [W3C PROV primer](https://www.w3.org/TR/prov-primer/) | Distinguish entity/activity/source attribution |

## Required review deliverables

Write a threat model and ADRs before coding: ID strategy, event ownership and fencing, storage migration/rollback, destination delivery semantics, OAuth adapter modernization, bridge process topology, cross-language schema, and explicit capture consent. For each ADR record alternative, failure behavior, acceptance tests and source evidence. Prioritize tests for crash boundaries, invalid frames, ambiguous duplicate sessions, lost peer, account switch, two tabs, import secrets and uncertain remote delivery. No claim of production readiness until actual Windows/Linux and browser smoke tests.
