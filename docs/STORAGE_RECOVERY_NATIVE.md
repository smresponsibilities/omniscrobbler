# Storage, recovery and native companion ADR

**Current repair specification:** [Consolidated Parts 1–4 audit](research/CONSOLIDATED_EXTENSION_AUDIT.md)
contains DEF-001 through DEF-028, dependencies and release gates. CS-092 is merged; all
follow-up IDs remain open. Treat earlier descriptions as historical where they conflict.

**Current sequencing:** [Extension-first decisions and external review reconciliation](research/EXTENSION_FIRST_DECISIONS.md)
controls conflicting roadmap and language proposals. The extension remains pure TypeScript;
desktop Go/Rust selection is deferred until extension reliability and browser gates.

**Research evidence:** [Source dossier](research/EVIDENCE_DOSSIER.md) and
[verification matrix](research/DESKTOP_VERIFICATION_MATRIX.md). Claims of support require the
corresponding validation gate, not merely a source link.

Status: proposed, pending benchmarks and implementation. The desktop product scope is superseded by
[Standalone desktop scrobbler](DESKTOP_SCROBBLER.md): standalone native capture is a first-class
product, not merely a backup companion. Storage/recovery contracts below remain applicable. This extends [Local ledger and private knowledge graph](LOCAL_LEDGER_AND_GRAPH.md). Browser extension remains fully usable without an app, cloud account or native dependency.

## Decision and alternatives

Keep TypeScript/WXT/Svelte for browser capture. First move authoritative records from the bounded storage.local arrays to IndexedDB in the extension. Use a single local transaction for an occurrence, checkpoint and outbox item; wait for commit before acknowledging. Investigate strict durability on supported browsers, persistent storage and quota handling; browser uninstall/profile deletion can still destroy local data. A backup outside the profile is necessary.

Build an independently useful Rust desktop scrobbler, with an early native capture spike in parallel
with ledger protocol and recovery design. Rust with SQLite (evaluate rusqlite) and Tauri 2 can reuse Svelte UI concepts, offers explicit native permissions and is suited to a local archive, CLI and native messaging. Go with SQLite and Wails is a credible alternative for a small service or CLI; simpler concurrency and builds may outweigh Rust if benchmarks or maintenance favor it. Neither language intrinsically guarantees smaller binaries, lower memory or safe storage. Benchmark identical workloads. Do not maintain two native cores, rewrite browser connectors, or require a desktop process. No companion code ships in this ADR.

Desktop first: Windows, Linux and macOS. Native media-session capture is a separate opt-in adapter feasibility study (Windows GSMTC, Linux MPRIS, documented macOS interfaces only). Do not claim access to every native app. Android and iOS have different permission and background limits; separate feasibility gates, no broad screen monitoring or private app scraping.

## Storage layout

- Settings, permission state and lightweight UI preferences stay in storage.local. Credentials remain separate from portable exports. Native tokens, if needed, use OS credential storage, not SQLite plaintext.
- IndexedDB object stores: works, units, occurrences, revisions, sessions, outbox, mappings, receipts, edges, collections, metadata and migration checkpoints. Stable local UUIDs with unique idempotency keys; revisions and graph edges reference local IDs.
- Index by timestamp, work/unit, pending retry time and destination; edges indexed by both endpoints. Cursor pagination (50–100 rows), bounded queries and transaction batching. Never scan/rewrite the entire history on a heartbeat.
- Merge observed playback intervals or store compact coverage ranges; retain coarse evidence, not raw ten-second heartbeats. Checkpoint active sessions on meaningful change and bounded cadence. Do not silently remove completed records. Drop or rotate rebuildable caches, old debug logs and obsolete checkpoints first.
- Deduplicate metadata and store external IDs separately. Artwork optional, bounded LRU and off-network by default; never store media files. Keep graph adjacency tables rather than graph DB or embeddings. Search via indexes first; add local FTS only when warranted.
- SQLite companion: normalized tables, foreign keys, unique constraints, WAL and synchronous=FULL for durable ledger writes, bounded WAL checkpoints, single writer, busy timeout and schema migrations. Use SQLite Online Backup API, not an unsafe copy of a live database. Validate integrity and foreign keys; retain a previous verified snapshot. Measure vacuum and index cost; never vacuum on each event.
- Estimate only: 100,000 occurrences at 0.5–2 KB each = 50–200 MB before indexes and metadata; 1 million = 0.5–2 GB. Actual size depends on data and indexes. No raw heartbeat archive.

## Recovery contract

| Failure | Required behavior |
| --- | --- |
| Worker killed during capture | Atomic transaction either commits occurrence+outbox+checkpoint or none; recover pending capture on restart. |
| Crash during remote request | Persist intent before request; use supported remote idempotency or read-back reconciliation. Unknown outcome requires review if API cannot deduplicate. |
| Network offline, 429, 401 | Preserve local record; per-destination retry clock and authentication state; resume after reconnect without replaying receipts. |
| Quota or disk full | Abort transaction, show explicit warning; free rebuildable cache or export to external file; never silently acknowledge completion. |
| Schema upgrade interrupted | Versioned resumable migration, verify counts/checksums, leave original intact until cutover; no partial destructive upgrades. |
| Corrupt backup | Validate schema, bounds, manifest hashes and IDs before import; quarantine bad file without modifying live data. |
| Browser uninstall or device loss | Restore from external encrypted or explicitly plaintext archive; credentials reconnected separately. No promise of recovery without backup. |
| User deletion | Clear dependent edges and queued writes; retain only minimal necessary suppression marker under explicit retention policy. Backups may still contain deleted records; explain and support deleting them. |

Offer manual portable JSONL/ZIP export, optional encrypted snapshots using reviewed authenticated encryption, checksum manifest and schema version. Encryption keys/passphrases never included in backup; lost passphrase cannot be recovered. Separate full local recovery from safe share export. Native app may offer opt-in scheduled local backups, retention 7 daily/4 weekly/12 monthly as a configurable proposal, external destination selected by user. Never silently upload. Test restore into fresh profile; no automatic outbound replay after import. Backups verified by opening, not merely file creation.

## Companion protocol

Use browser native messaging rather than open localhost HTTP by default. Install host manifest with exact Chrome extension IDs / Firefox allowed_extensions, explicit permission and user pairing. Use length-limited versioned JSON frames and allowlisted operations, no shell execution or arbitrary file paths. Browser keeps durable local outbox and sends stable occurrence IDs; app acknowledges only after SQLite commit. Reconnect resumes from acknowledged cursor; duplicates return same receipt. App failure or absence does not block browser capture. Avoid split-brain: extension owns capture until explicit archive handoff, companion owns only confirmed archived records; never allow both to independently mutate same delivery plan. Export/import protocol is the fallback. Threat-model malicious websites, compromised extension, replay, host crash and local profile separation.

## Measurable gates (targets, not benchmarks)

Run synthetic 10k/100k/1m occurrence datasets, including repeat sessions, graph edges and partial deliveries; report bytes per row, p50/p95 write and query latency, memory, CPU, backup/restore duration, installer size and idle RSS on named OS/hardware. Initial targets: p95 indexed 100-row query under 100 ms at 100k; capture commit under 100 ms p95 excluding network; no whole-history rewrite; exact restore count and hashes; zero acknowledged local loss in process-kill tests. Do not confuse process crash with power-loss guarantees. Compare Go and Rust prototypes with identical SQLite settings, payloads and UI scope. Test desktop packaging and native bridge on three OSes; signed releases and updater verification before distribution.

## Sequencing

S01: benchmark current storage and IndexedDB; migration/rollback proof.
S02: atomic ledger/outbox and indexed pagination; quota and crash tests.
S03: versioned safe portable archive and restore drill, secret exclusion, recovery UI.
S04: native protocol specification and Rust/Go benchmark spike, decision review; native capture
prototype follows D0/D1 in the desktop roadmap.
S05: optional Rust CLI and SQLite archive, native messaging bridge with ack/replay.
S06: Tauri/Svelte desktop UI for history, search, graph, backup and migration.
S07: opt-in desktop native media capture, platform-specific evidence; mobile feasibility only.

## References

- [MDN storage quotas](https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria), [Chrome extension storage](https://developer.chrome.com/docs/extensions/develop/concepts/storage-and-cookies)
- [SQLite backup API](https://sqlite.org/backup.html), [SQLite pragmas](https://www.sqlite.org/pragma.html), [corruption hazards](https://sqlite.org/howtocorrupt.html)
- [Chrome native messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging), [Firefox native messaging](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/Native_messaging)
- [Tauri architecture](https://v2.tauri.app/concept/architecture/), [Tauri security](https://v2.tauri.app/security/), [Wails](https://wails.io/)


## Firefox Stats overflow process-death check

Stats keeps small title counts in memory. When that tally spills to IndexedDB, it now uses the
same scoped scratch lease as local export staging. The scratch lease is registered before opening
the database, refreshed during writes, and reclaimed when abandoned. Old unregistered scratch
names are not blindly swept: another running build could still own them.

On Linux, install the pinned candidate Firefox output in an isolated test profile and run
`tests/browser/analytics-crash-firefox.py <path-to-unpacked-firefox>` with Selenium, Firefox
and geckodriver. The harness starts with 1,200 fixture History rows, deliberately holds a second
native IndexedDB connection to block the real Stats scratch deletion, and verifies a five-count
title already persisted. It then validates the browser executable, PID and disposable profile
before a real SIGKILL. The same profile is reopened with the exact package to verify that startup
reclaims the abandoned scratch and leaves the independent database, all History, and queue/receipt
state untouched. Stats can then compute the same top title from the durable History.

This checks a real browser main-process crash, not device power loss, a real account/provider
delivery, multi-part backup interruption, or actual storage exhaustion.

## Interrupted multipart restore

Backup verifies the chain manifest and exact names, byte lengths and digests of all parts before
offering any restore. The browser may return selected files in any order. The importer follows the
manifest's order and rejects duplicate filenames, duplicate occurrence IDs, missing files and
extra files. The preview shows which entries would be new, but it has not modified History.
Confirming performs one strict IndexedDB transaction and rechecks each ID's presence;
a stale classification or detached delivery/session evidence rejects the entire merge. Existing
rows, account bindings, active jobs and receipts are not overwritten or reattached.

Pending restore data is owned by the preview's locked scratch lease, not by History. Dismissal,
cancellation or expiry cleans it up; an expired preview from an interrupted browser is reclaimed at
startup. The Linux harness `tests/browser/multipart-restore-firefox.py <exact unpacked package>`
uses two fixture files with 1,002 total entries and a real Firefox file input. It reverses chooser
order, verifies without committing, advances only the disposable lease's clock boundary, and kills
the verified profile before confirmation. It then checks recovery, a stale cross-tab ID, an exact
successful merge, and unchanged fixture account, queue, receipts and session state.

This is a native process-interruption and offline restore test, not a real provider/account, actual
storage exhaustion, hardware failure, or proof of a kill during the final committed transaction.

Each new export names its manifest and numbered parts with one unique dated bundle stem. Repeat
exports into the same download directory no longer make Firefox add collision suffixes to numbered
files that must match the manifest. The archive format and restore checks are unchanged. Existing
archives remain supported under the exact filenames in their manifests.


Run the same Firefox harness with `CHECK_FINAL_RESTORE_CRASH=1` to exercise interruption inside the
final write, not just while reviewing a preview. The harness uses the
[WebDriver BiDi active-document realm](https://www.w3.org/TR/webdriver-bidi/#command-script-evaluate)
to observe a real successful IndexedDB add and a read in the same strict read/write transaction.
Test-only native reads keep that transaction open without replacing any persistence. Before the
browser can acknowledge the restore, the verified disposable process receives SIGKILL. A fresh
browser sees none of that transaction's new History rows and the original fixture queue, receipts
and account remain unchanged. The harness then ages only the abandoned lease, verifies cleanup on
a second restart, and proves that a normal acknowledged retry survives another process kill. This
is not a physical power-loss or native quota test.

History streams fence precisely on changes their readers can observe. A session-only heartbeat or
a throttled resume checkpoint must not invalidate a prepared backup, while a visible checkpoint,
a delivery claim/receipt, or another real History mutation still aborts the snapshot. Older
writers and unrelated ledger operations invalidate a session-only hint whenever they advance the
global revision. This does not change capture, persisted playback progress or advisory event
notifications.

The installed Firefox `E2_JOURNEY=video-export-heartbeat` supplies a native-approved silent
loopback player, pauses the real backup once just before hashing its first part, and observes a
durable playback-only checkpoint without a History change. The previous build rejected the
backup; the updated build completes the 1,003-entry manifest. Unit controls still reject changes
to a visible History checkpoint or to a pending delivery's claim.
