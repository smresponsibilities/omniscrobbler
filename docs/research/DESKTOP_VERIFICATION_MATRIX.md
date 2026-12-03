# Desktop verification and research matrix

Companion to [Evidence dossier](EVIDENCE_DOSSIER.md). All scenarios below are planned, not executed. Keep focused unit tests, real-module integration tests, native mock contracts, real OS smoke tests and external API tests distinct. Each trace records evidence IDs, OS build, player/browser version, capture method, permission status, normalized metadata availability, event timestamps, expected/actual logical event count, delivery receipts and result. Redact account IDs, URLs with secrets and personal titles; use synthetic media whenever possible.

## Capture experiments

| ID | Scenario | Expected observation and assertion | Evidence |
| --- | --- | --- | --- |
| V01 | Windows Spotify desktop, extension absent | Discover only allowed session; playback state and actual metadata documented; one logical event per qualified listen | N01–N05 |
| V02 | Windows Chrome YouTube and YouTube Music, extension absent | Distinguish what OS reports from inferred category; unknown remains unknown | N09–N10,N13 |
| V03 | Linux Spotify, VLC, mpv, Chromium, Firefox | Test each separately and record whether MPRIS interface exists; no blanket claim | N06–N08 |
| V04 | Multiple simultaneous sessions, same title | Distinct session generations; no title-only dedupe | N02,N08,N14 |
| V05 | Pause, seek, replay, sleep/wake, clock change | Do not count pause or seek jumps as consumed playback; repeat occurrence separate | N04,N07 |
| V06 | D-Bus restart, Windows event overflow, process exit | Re-enumerate, remove vanished session, retain committed history | N03,N06,N15,N16 |
| V07 | Unknown artist/duration, advertisement, remote playback | Do not fabricate fields or completion; exclude ambiguity from auto-send | N10,I11 |
| V08 | macOS supported per-app route | Document actual public authorization and metadata; no private framework bypass | N11,N12,I15 |
| V09 | Paired extension and desktop report one YouTube play | One occurrence with two provenance records, only one delivery writer | N09,N13,S11,S12 |
| V10 | Browser session with no URL, site blocked | Require explicit browser-wide allow or skip; no bypass of site exclusion | N10,C06 |
| V11 | App permission denied/revoked, pause capture, quit | Stop tracking; no new local or remote events | N14,S13 |

## Delivery and migration experiments

| ID | Scenario | Expected assertion | Evidence |
| --- | --- | --- | --- |
| V12 | Music now playing then completed | Transient and durable records separate; provider-specific threshold | I01,I02 |
| V13 | Last.fm/ListenBrainz 401, 429, 503 | Independent destination retry/auth state; stable local record | I01,I05 |
| V14 | Remote request times out after provider accepted | Reconcile via supported receipt/readback; unknown remains uncertain, no blind replay | I03,I19 |
| V15 | Import history twice, switch tracker | Same source occurrence and original timestamps; preview no writes; supported mapping only | I04,I18 |
| V16 | Destination rejects old date or unsupported kind | Preserve local record; report reason without falsifying progress | I12,I18 |
| V17 | Plex events and local playback overlap | Explicit source correlation; verify paid-feature requirement and authorized setup | I17 |
| V18 | Spotify API unavailable or quota-restricted | Native capture continues, no credential bypass | I08–I14 |
| V19 | Link a paper and course to documentary/book | Local graph edge, namespaced DOI, no outbound activity upload | I20,I21 |

## Storage/recovery and security experiments

| ID | Scenario | Expected assertion | Evidence |
| --- | --- | --- | --- |
| V20 | Kill worker before/after ledger commit | No acknowledged local loss; no double occurrence | S01,S04 |
| V21 | Browser quota, low disk, cache cleanup | No silent eviction of journal, clear error, recover after space available | S02,S03,S05 |
| V22 | SQLite concurrent readers/checkpoint/write | Patched runtime, one writer, verify restored count and integrity | S06–S09 |
| V23 | Truncated, corrupt, wrong-schema, huge backup | Reject before mutation; keep existing history; bounded decompression | S03,S10 |
| V24 | Uninstall/reinstall then restore | Same IDs, timestamps and edges; credentials excluded; no auto-replay | S03,S10 |
| V25 | Native bridge oversized frame, spoofed origin, disconnect | Reject invalid message; ack only after commit; resume correct cursor | S11,S12 |
| V26 | Remote content or unexpected webview attempts native action | Permission denied; no arbitrary file or shell capability | S13,S14 |
| V27 | Tampered updater or lost signing key | Reject tampering; documented key backup and recovery procedure | S15 |
| V28 | Actual Chromium extension workflow | Persistent test profile, enable source, watch, history, revoke; Firefox independently tested | S16 |

## Performance and compatibility reporting

Benchmark 10k/100k/1m records with identical generated datasets for IndexedDB and SQLite. Record file size, WAL size, p50/p95 commit and query, idle RSS/CPU, startup, wake latency, backup and restore duration. Measure steady state and event bursts. Run Windows/Linux capture tests on real desktop sessions, not CI build results alone; macOS and Firefox have their own verification gates. Publish exact commands, OS/runtime versions and raw synthetic traces when available. For native app release, record app installer/signature verification, dependency license scan and patched SQLite runtime. Status labels: candidate, mock-tested, fixture-tested, live-verified, unsupported, regressed. Never upgrade a status solely because a dependency compiles.
