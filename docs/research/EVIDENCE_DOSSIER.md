# Evidence dossier — desktop capture, portable history and recovery

**Independent review:** [Cross-platform contracts and security review](CROSS_PLATFORM_CONTRACTS.md)
and [external LLM review handoff](EXTERNAL_REVIEW_HANDOFF.md). These identify proposed
changes and unresolved security/architecture questions, not shipped features.

Research snapshot: 2026-12-04 (IST). This document records public evidence, not live app tests. The Pano source references are pinned to inspected commits. Other links are mutable documentation; recheck when implementing. Evidence levels: primary API/standard/policy, pinned source inspected, project documentation, community report, deprecated reference. None implies OmniScrobbler already implements a feature. Summaries are original paraphrases, not copied documentation.

## Native capture and platform constraints

| ID / source | Evidence type | Finding | Engineering consequence / gate |
| --- | --- | --- | --- |
| N01 [Microsoft GSMTC manager](https://learn.microsoft.com/en-us/uwp/api/windows.media.control.globalsystemmediatransportcontrolssessionmanager) | Primary API | Enumerate available sessions; distinguish current session from all sessions. | D0: enumerate multiple apps; no fallback to arbitrary processes. |
| N02 [Microsoft GSMTC session](https://learn.microsoft.com/en-us/uwp/api/windows.media.control.globalsystemmediatransportcontrolssession) | Primary API | Per-session playback, timeline and metadata interfaces. | D0: independently validate missing fields and session removal. |
| N03 [Microsoft sessions changed](https://learn.microsoft.com/en-us/uwp/api/windows.media.control.globalsystemmediatransportcontrolssessionmanager.sessionschanged) | Primary API | Session arrival/removal notification. | D0: launch and exit players; reconcile full session snapshot. |
| N04 [Microsoft timeline changed](https://learn.microsoft.com/en-us/uwp/api/windows.media.control.globalsystemmediatransportcontrolssession.timelinepropertieschanged) | Primary API | Timeline change notification, not proof of continuous observation. | D0: seek, pause, rate, sleep/wake traces. |
| N05 [Microsoft media control namespace](https://learn.microsoft.com/en-us/uwp/api/windows.media.control) | Primary API | Only sessions integrated with system controls are exposed. | D0: label non-reporting players unsupported; no universal claim. |
| N06 [MPRIS 2.2](https://specifications.freedesktop.org/mpris/latest/) | Standard | D-Bus media-player discovery and property changes. | D1: enumerate session bus, test owner restart. |
| N07 [MPRIS Player interface](https://specifications.freedesktop.org/mpris/latest/Player_Interface.html) | Standard | Position in microseconds; ordinary property changes do not signal each position advance. | D1: monotonic clock plus bounded resampling; test Seeked. |
| N08 [MPRIS TrackList](https://specifications.freedesktop.org/mpris/latest/Track_List_Interface.html) | Standard | Track IDs are scoped to player context; playlist need not be complete. | D1: no globally unique assumption from object path. |
| N09 [MDN Media Session](https://developer.mozilla.org/en-US/docs/Web/API/Media_Session_API) | Platform reference | Web pages can provide custom media metadata for OS presentation. | D4: compare bare browser vs extension-enriched metadata. |
| N10 [MDN metadata property](https://developer.mozilla.org/en-US/docs/Web/API/MediaSession/metadata) | Platform reference | Site/browser determines reported metadata. | D4: missing artist, episode and URL remain unknown. |
| N11 [Apple WWDC26 Now Playing framework](https://developer.apple.com/videos/play/wwdc2026/312/) | Primary API presentation | Apple describes publishing an app's own local and remote media sessions. | D6: do not infer cross-app read permission; verify public APIs. |
| N12 [macOS public API request FB17228659](https://github.com/feedback-assistant/reports/issues/637) | Community report | Reports restricted private MediaRemote reads in macOS 15.4; not an Apple policy statement. | D6: no private entitlement bypass or injection. |
| N13 [Pano browser limitations FAQ](https://github.com/kawaiiDango/pano-scrobbler/blob/cdec4cf988e0eb120e80d31f95a0facd3abb3e31/faq.md) | Pinned source inspected | Pano documents differing metadata quality and duplicate Spotify scrobbles. | D4: source provenance, explicit pairing, duplicate detection. |
| N14 [Pano desktop listener](https://github.com/kawaiiDango/pano-scrobbler/blob/cdec4cf988e0eb120e80d31f95a0facd3abb3e31/composeApp/src/jvmMain/kotlin/com/arn/scrobble/media/DesktopMediaListener.kt) | Pinned source inspected | Allowed apps and per-session metadata/playback tracking. | D0/D1: independent session state, app exclusions. |
| N15 [Pano Rust Windows source](https://github.com/kawaiiDango/pano-native-components/blob/62d659c5335a7d7780d7aee7532002e06ff134b8/pano-native-components/src/media_listener/windows_smtc.rs) | Pinned source inspected | WinRT callbacks and bounded events feed native session tracking. | D0: independently implement from OS docs; overflow resync. |
| N16 [Pano Rust Linux source](https://github.com/kawaiiDango/pano-native-components/blob/62d659c5335a7d7780d7aee7532002e06ff134b8/pano-native-components/src/media_listener/linux_mpris/mpris_listener.rs) | Pinned source inspected | D-Bus player discovery and name ownership events. | D1: independently implement; reconnect and generation tests. |
| N17 [Pano Cargo manifest](https://github.com/kawaiiDango/pano-native-components/blob/62d659c5335a7d7780d7aee7532002e06ff134b8/pano-native-components/Cargo.toml) | Pinned source inspected | Rust, Windows bindings, zbus and async runtime establish architectural precedent. | D0: evaluate current dependencies and licenses independently. |

## Destinations, imports and metadata

| ID / source | Evidence type | Finding | Engineering consequence / gate |
| --- | --- | --- | --- |
| I01 [Last.fm scrobbling guide](https://www.last.fm/es/api/scrobbling) | Primary API | Listening duration and now-playing are separate concerns; half-duration or four-minute threshold. | D2: verify full rules, minimum length, start timestamp, per-item response and retry classification before implementation. |
| I02 [ListenBrainz submission JSON](https://listenbrainz.readthedocs.io/en/latest/users/json.html) | Primary API | Temporary playing_now is different from persistent single/import; playing_now lacks timestamp. | D2: test distinct payloads; never treat transient success as durable receipt. |
| I03 [ListenBrainz core](https://listenbrainz.readthedocs.io/en/latest/users/api/core.html) | Primary API | Submission and history endpoints exist. | L03/L05: validate auth, bounds, response and duplicate behavior. |
| I04 [ListenBrainz history exports](https://listenbrainz.readthedocs.io/en/latest/users/api/export.html) | Primary API | Export supports history ranges; incremental queries are documented. | L04: import preview and cursor checkpoint; keep source timestamps. |
| I05 [ListenBrainz API rate limits](https://listenbrainz-server.readthedocs.io/en/latest/dev/api.html) | Primary API | Rate-limit headers and token-aware usage. | L03: per-destination rate limit and retry clock. |
| I06 [MusicBrainz API](https://musicbrainz.org/doc/MusicBrainz_API) | Primary API | Recording, release and identifier lookup are available. | D2: record separate recording/release IDs; do not collapse live/remaster variants. |
| I07 [MusicBrainz rate limiting](https://musicbrainz.org/doc/MusicBrainz_API/Rate_Limiting) | Primary policy | Requests are limited by service policy. | D2: explicit lookup, bounded cache, identifying agent; confirm current limits. |
| I08 [Spotify Feb 2026 access announcement](https://developer.spotify.com/blog/2026-02-06-update-on-developer-access-and-platform-security) | Dated primary policy | Developer access restrictions changed beginning February 11, 2026. | D0: native capture must work without Spotify app registration. |
| I09 [Spotify migration guide](https://developer.spotify.com/documentation/web-api/tutorials/february-2026-migration-guide) | Primary policy | Development mode owner Premium requirement and client restrictions. | D2: separate opt-in integration feasibility; do not promise mass distribution. |
| I10 [Spotify quota modes](https://developer.spotify.com/documentation/web-api/concepts/quota-modes) | Primary policy | Extended quota subject to approval. | D2: no evasion through multiple keys or shared credentials. |
| I11 [Spotify playback state](https://developer.spotify.com/documentation/web-api/reference/get-information-about-the-users-current-playback) | Primary API | Account playback and device details can differ from local playback. | D2: provenance of local vs remote playback; optional scope. |
| I12 [Spotify recently played](https://developer.spotify.com/documentation/web-api/reference/get-recently-played) | Primary API | History endpoint excludes podcast episodes. | L04: don't promise comprehensive spoken-audio imports. |
| I13 [Spotify developer policy](https://developer.spotify.com/policy) | Primary policy | Restrictions on API data usage and manipulating counts. | D2: review data retention, user authorization and legitimate playback; no fake plays. |
| I14 [Spotify rate limits](https://developer.spotify.com/documentation/web-api/concepts/rate-limits) | Primary API | 429 and quotas are distinct constraints. | L03: rate-limit response handling; no retry storms. |
| I15 [Apple Music recently played tracks](https://developer.apple.com/documentation/applemusicapi/get-v1-me-recent-played-tracks) | Primary API | User-authorized history route exists. | D6: validate timestamp completeness, authorization, terms; no universal native capture claim. |
| I16 [Apple MusicKit](https://developer.apple.com/musickit/) | Primary API | Music library and account-specific recent listening are supported use cases. | D6: evaluate documented integration instead of private APIs. |
| I17 [Plex webhooks](https://support.plex.tv/articles/115002267687-webhooks/) | Primary support | Server events can be delivered to configured endpoints; Plex Pass required for owner/admin. | D5: document subscription requirement; explicit integration and deduplication. |
| I18 [Trakt API use policy](https://developer.trakt.tv/docs/api-use-policy) | Primary policy | User-requested migration of own history is permitted; catalog redistribution is not. | L04/L05: restrict portable history to owned activity, separate catalog cache and provider metadata. |
| I19 [Trakt legacy sync reference](https://trakt.docs.apiary.io/reference/sync) | Deprecated reference | Historical sync/history and receipts illustrate capability, not current contract. | L03: reverify current endpoints against developer.trakt.tv before coding. |
| I20 [OpenAlex API](https://help.openalex.org/api/) | Primary API | Scholarly works and authors can be looked up. | G03: optional explicit paper metadata lookup; no remote personal graph upload. |
| I21 [OpenAlex data identifiers](https://help.openalex.org/data/) | Primary API | DOI, ORCID and other external ID mappings are documented. | G01: local UUID plus namespaced identifier, keep source provenance. |

## Storage, recovery, permissions and verification

| ID / source | Evidence type | Finding | Engineering consequence / gate |
| --- | --- | --- | --- |
| S01 [Chrome worker lifecycle](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle) | Primary platform | Workers can terminate; IndexedDB supported. | L01: transaction before completion acknowledgement; kill/restart fixtures. |
| S02 [Chrome storage and cookies](https://developer.chrome.com/docs/extensions/develop/concepts/storage-and-cookies) | Primary platform | Extension origin storage and unlimitedStorage behavior. | S01: test quotas, do not confuse permission with free disk or backup. |
| S03 [MDN storage quotas](https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria) | Platform reference | Browser-managed storage can be evicted or explicitly cleared. | S03: recovery outside browser profile is required. |
| S04 [MDN IndexedDB](https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API) | Platform reference | Structured local indexed storage. | L01: compare record storage and indexed queries to existing array writes. |
| S05 [MDN Firefox storage.local](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/storage/local) | Platform reference | Even unlimitedStorage can hit global space limits. | S02: quota failure surfaced; no false commit acknowledgement. |
| S06 [SQLite WAL](https://www.sqlite.org/wal.html) | Primary implementation | WAL checkpoints and concurrency constraints; also documents WAL-reset bug. | S05: one writer, bounded checkpoints, patched library. |
| S07 [SQLite news](https://www.sqlite.org/news.html) | Dated primary implementation | 3.51.3 release fixes WAL-reset corruption issue; later patch history matters. | S05: verify runtime sqlite_version/source ID and patched line; pin reviewed version. |
| S08 [SQLite PRAGMA](https://www.sqlite.org/pragma.html) | Primary implementation | WAL synchronous FULL adds durability sync at commit. | S05: test crash vs power failure separately; measure performance. |
| S09 [SQLite atomic commit](https://www.sqlite.org/atomiccommit.html) | Primary implementation | Atomicity relies on storage and filesystem assumptions. | S02/S05: fault injection; no unconditional power-loss promise. |
| S10 [SQLite corruption hazards](https://www.sqlite.org/howtocorrupt.html) | Primary implementation | Unsafe file manipulation and sync behavior can cause loss. | S03: no copying open DB as recovery method; test restore. |
| S11 [Chrome native messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging) | Primary platform | Origin allowlist, framing, host-to-browser 1 MB limit and sender validation. | D4: cap messages at 64 KiB proposed; reject bad origins and malformed frames. |
| S12 [Firefox native messaging](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/Native_messaging) | Platform reference | Firefox uses allowed_extensions rather than Chromium allowed_origins. | D4: separate manifests and install/uninstall tests. |
| S13 [Tauri security](https://v2.tauri.app/security/) | Primary framework | Trust boundaries separate webview and native authority. | D3: no arbitrary shell, filesystem or remote webview privileges. |
| S14 [Tauri capabilities](https://v2.tauri.app/security/capabilities/) | Primary framework | Capabilities may combine across assigned windows. | D3: review effective least-privilege permissions per window. |
| S15 [Tauri updater](https://v2.tauri.app/plugin/updater/) | Primary framework | Updater verifies signatures; signing key loss affects future updates. | D3: signed artifact verification, offline key backup, package-manager conflict policy. |
| S16 [Playwright Chrome extensions](https://playwright.dev/docs/chrome-extensions) | Primary test tooling | Persistent Chromium context required; bundled Chromium recommended for sideloading. | R0: actual Chromium browser journey; separate Firefox test route, no false parity. |

## Competitive evidence and adjacent designs

| ID / source | Evidence type | Finding | Engineering consequence / gate |
| --- | --- | --- | --- |
| C01 [Rescrobbled](https://docs.rs/crate/rescrobbled/latest) | Published package documentation | Rust MPRIS daemon, multiple ListenBrainz-compatible destinations, player filters and optional systemd user service. | D1/D2: competitor for Linux music; benchmark idle footprint and filters. |
| C02 [Rescrobbled changelog](https://docs.rs/crate/rescrobbled/latest/source/CHANGELOG.md) | Dated package changelog | 0.10.0 dated June 18, 2026; regex whitelist and secret-file support. | D2: secrets never in logs/export; user-controlled filters. |
| C03 [ListenBrainz integration directory](https://listenbrainz.org/add-data/) | Primary project directory | Multiple browser, hardware, desktop and server music integrations exist. | D2/D5: reuse supported interoperability; no claim music tracking is unique. |
| C04 [MusicBrainz external resources](https://musicbrainz.org/doc/External_Resources) | Primary community directory | Catalog includes macOS scrobblers and music players. | D6: investigate app-specific alternatives before making compatibility claims. |
| C05 [ActivityWatch](https://github.com/ActivityWatch/activitywatch) | Project documentation | Local-first watchers and activity dashboard already demonstrate multi-source architecture. | D4/G02: learn source attribution and aggregation without capturing unrelated windows or AFK activity. |
| C06 [ActivityWatch browser watcher](https://github.com/ActivityWatch/aw-watcher-web) | Project documentation | Browser watcher can enrich app-level observations but records sensitive titles/URLs. | D4: explicit allowlist; minimize URLs and never ingest whole browsing history. |
| C07 [ActivityWatch FAQ](https://github.com/ActivityWatch/docs/blob/master/src/faq.rst) | Project documentation | Browser and platform support vary; local data is core to product. | D3: publish platform-specific compatibility rather than universal claims. |

## Research conclusions and conflicting evidence

- Native music capture is viable in principle on Windows/Linux, but Spotify, Chrome, Firefox, VLC and all other named apps need actual versioned observation tests. Pano and Rescrobbled demonstrate prior art, not Omni coverage. No extension is required for compliant native sessions; browser enrichment is optional and improves precision.
- Apple's WWDC26 public framework discusses publishing sessions. A community report describes private framework restrictions in macOS 15.4. These are different claims; neither proves a stable public global observer. Keep macOS capture scoped to supported integrations until a public API spike proves otherwise.
- Spotify account data can describe remote listening, is access-controlled, and does not cover all podcast history. Avoid provider credentials for baseline capture. Do not conflate platform metadata terms with independently observed local history.
- Trakt allows user-requested migration but restricts redistribution of catalog content. Keep source-owned activity distinct from provider metadata; compare destination capabilities and terms before export. Never advertise complete portability when the remote service lacks the needed write operation.
- WAL is not a backup. SQLite's 2026 WAL-reset fix is a concrete reason to check the actual bundled library and maintain crash recovery tests. Require a supported patched SQLite line, not simply a crate version or arbitrary minimum. Backup and restore verification remains mandatory.
- Local-first architecture is not unique; differentiate with verified consumption evidence, cross-category identities, user-owned migration and private graph rather than generic time tracking.

## Maintenance policy

Before starting a roadmap ticket, cite evidence IDs, review the current source, record API version and date, and attach a reproducible fixture or consented smoke-test trace. Re-audit provider policies and dependencies at release and quarterly. Record contradictory evidence, unsupported apps and failure results; do not silently delete them. Pano sources are GPL-3.0 and used as architectural evidence only. No copied code, assets, large external datasets or copyrighted screenshots are included. No paid API access, physical device tests, live OAuth mutation or native benchmarks were performed for this dossier.
