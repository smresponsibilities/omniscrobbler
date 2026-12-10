# Standalone desktop scrobbler — architecture and roadmap

**Current repair specification:** [Consolidated Parts 1–4 audit](research/CONSOLIDATED_EXTENSION_AUDIT.md)
contains DEF-001 through DEF-028, dependencies and release gates. CS-092 is merged; all
follow-up IDs remain open. Treat earlier descriptions as historical where they conflict.

**Current sequencing:** [Extension-first decisions and external review reconciliation](research/EXTENSION_FIRST_DECISIONS.md)
controls conflicting roadmap and language proposals. The extension remains pure TypeScript;
desktop Go/Rust selection is deferred until extension reliability and browser gates.

**Independent review:** [Cross-platform contracts and security review](research/CROSS_PLATFORM_CONTRACTS.md)
and [external LLM review handoff](research/EXTERNAL_REVIEW_HANDOFF.md). These identify proposed
changes and unresolved security/architecture questions, not shipped features.

**Research evidence:** [Source dossier](research/EVIDENCE_DOSSIER.md) and
[verification matrix](research/DESKTOP_VERIFICATION_MATRIX.md). Claims of support require the
corresponding validation gate, not merely a source link.

Status: proposed, source-audited 2026-12-04. This supersedes the earlier backup-companion-first
direction in [Storage, recovery and native companion](STORAGE_RECOVERY_NATIVE.md).
The goal is a complete, independently useful PC application that tracks media playing in other
applications. The browser extension is optional and adds richer context, not a prerequisite.
The extension must also continue to work without the desktop application.

## 1. Reference audit: how Pano actually works

Pano is a desktop music scrobbler, not an audio player or an extension-dependent capture service.
At pinned source revision [cdec4cf](https://github.com/kawaiiDango/pano-scrobbler/tree/cdec4cf988e0eb120e80d31f95a0facd3abb3e31),
the [desktop listener](https://github.com/kawaiiDango/pano-scrobbler/blob/cdec4cf988e0eb120e80d31f95a0facd3abb3e31/composeApp/src/jvmMain/kotlin/com/arn/scrobble/media/DesktopMediaListener.kt)
receives active sessions and metadata/playback changes, tracks sessions by app identity, filters
allowed applications and blocked hostnames, and removes disappeared sessions. It delegates native
events to a separate native library. Its [FAQ](https://github.com/kawaiiDango/pano-scrobbler/blob/cdec4cf988e0eb120e80d31f95a0facd3abb3e31/faq.md)
explicitly says browser metadata quality depends on the site's Media Session implementation and
recommends Web Scrobbler for stronger browser coverage.

The crucial discovery is that [pano-native-components](https://github.com/kawaiiDango/pano-native-components/tree/62d659c5335a7d7780d7aee7532002e06ff134b8)
is already written in Rust, with a JNI bridge to Kotlin. Source inspected:

| Native source | Observed mechanism | Independent Omni implementation |
| --- | --- | --- |
| [Cargo manifest](https://github.com/kawaiiDango/pano-native-components/blob/62d659c5335a7d7780d7aee7532002e06ff134b8/pano-native-components/Cargo.toml) | Tokio, windows bindings, zbus, IPC | Rust core without JNI/Kotlin, evaluate stable crate versions |
| [Windows listener](https://github.com/kawaiiDango/pano-native-components/blob/62d659c5335a7d7780d7aee7532002e06ff134b8/pano-native-components/src/media_listener/windows_smtc.rs) | System media session manager, session change callback, metadata/playback/timeline event types, session map and bounded channel | WinRT event adapter, initial enumeration, resync on dropped events |
| [Linux listener](https://github.com/kawaiiDango/pano-native-components/blob/62d659c5335a7d7780d7aee7532002e06ff134b8/pano-native-components/src/media_listener/linux_mpris/mpris_listener.rs) | Session D-Bus, MPRIS player names, ownership changes, per-player listeners | zbus adapter, unique bus-owner generations, reconnect |
| [Media events](https://github.com/kawaiiDango/pano-native-components/blob/62d659c5335a7d7780d7aee7532002e06ff134b8/pano-native-components/src/media_events.rs) | Separate session, metadata, timeline and playback events | Typed normalized observations with optional fields and provenance |

Pano's README lists music destinations, regex edits, app filters, tray/CLI automation, charts,
local CSV/JSONL, notifications, history edits and Discord presence. These are parity research
targets, not requirements to copy. Both reference repositories are GPL-3.0; implement independently
from public OS specifications, not copied code, assets or naming. Source inspection is not a
hands-on compatibility test of Spotify, browsers or any player.

## 2. Product definition and install modes

- Desktop only: install, open, discover media sessions, approve individual apps, play a song in
  Spotify or a supported browser/player, observe now playing, qualify and commit history locally.
  Connect optional music/video destinations later; no extension or Spotify account required for
  OS capture. Closing the window hides it to tray if opted in; explicit Quit stops capture.
- Extension only: existing web video/reading connectors, permission controls, local history and
  web destinations remain independently useful.
- Both: explicit pairing; desktop receives enriched browser observations, correlates them with OS
  sessions, shows one now-playing record and commits one logical occurrence. The extension buffers
  offline until desktop acknowledgement and avoids a second destination writer.
- Desktop UI: Now Playing, History, Library, Sources, Destinations, Corrections, Queue, Graph,
  Statistics, Recovery, Settings, and accessible tray menu. First-run local-only option, global
  pause, per-app and per-site allowlist, source health and clear unsupported-source messages.
- CLI: status, pause/resume, source list, history export, backup verify/restore preview, diagnostics.
  Explicit confirmation for destructive commands. No public unauthenticated HTTP listener.
- No integrated media playback required, no screen capture, keylogging, microphone recording,
  accessibility scraping, DRM bypass, process injection, arbitrary browser database reads or
  collection of ordinary browsing history.

## 3. Platform capture routes

| Platform | Route | Coverage boundary |
| --- | --- | --- |
| Windows 10/11 | WinRT GlobalSystemMediaTransportControlsSessionManager (GSMTC) using windows crate | Only apps exposing sessions through SMTC; browser metadata can be incomplete |
| Linux | MPRIS v2 via user session D-Bus using zbus | Only compliant players and sandbox-accessible sessions |
| macOS | Optional browser extension and documented app-specific integrations; feasibility spike | No verified supported public universal cross-app observer; MPNowPlayingInfoCenter publishes an app's own metadata, not proof of global read access |
| Android/iOS | Separate future native feasibility and user consent | Different OS permission and background constraints; no desktop parity claim |

Windows adapter: request manager; enumerate all available sessions, not only current session;
subscribe to SessionsChanged, MediaPropertiesChanged, PlaybackInfoChanged and TimelinePropertiesChanged;
read initial state and recheck after resume or event overflow. Use source app identity plus a
session-generation discriminator where available; multiple sessions may share one app identity,
so never key only by friendly name. Timeline position is as of last update; use monotonic elapsed
time, playback rate and bounded resampling while playing, not wall-clock jumps. Handle missing
artist/album/duration and access denied without fabricating values. Unsubscribe on removal/quit.

Linux adapter: enumerate org.mpris.MediaPlayer2.* on the session bus, subscribe to NameOwnerChanged,
PropertiesChanged and Seeked, query player identity, metadata, rate, playback status and position.
MPRIS Position does not emit normal property-change signals; estimate using monotonic time and
reconcile periodically. Track IDs may be object paths scoped to a player. Normalize microseconds
and Windows ticks to integer milliseconds with overflow checks. Reconnect after D-Bus failure;
handle player disappearance, Flatpak/Snap permissions and missing fields.

Reference APIs: [Microsoft session manager](https://learn.microsoft.com/en-us/uwp/api/windows.media.control.globalsystemmediatransportcontrolssessionmanager),
[session](https://learn.microsoft.com/en-us/uwp/api/windows.media.control.globalsystemmediatransportcontrolssession),
[MPRIS spec](https://specifications.freedesktop.org/mpris/latest/Player_Interface.html),
[Apple Now Playing](https://developer.apple.com/documentation/mediaplayer/mpnowplayinginfocenter).

## 4. Application coverage matrix — candidates, not verified claims

| Application/source | Desktop-only route | Optional enrichment or fallback |
| --- | --- | --- |
| Spotify desktop | GSMTC/MPRIS if exposed | Track IDs from authorized provider metadata; distinguish podcasts and remote playback when evidence exists |
| Spotify Web | Browser OS session if exposed | Extension provides site and canonical track URL; optional official integration |
| YouTube / YouTube Music | Chrome/Edge/Firefox session if exposed | Extension identifies video ID, music vs ordinary video, playlist/course |
| Apple Music, Tidal, Deezer, Amazon Music | OS session where supported | Per-app validation; no guarantee or reverse-engineered API |
| VLC, mpv, foobar2000, MusicBee, local files | OS session where supported | Explicit supported plugin/IPC only where needed; do not index files automatically |
| Netflix, Prime Video, Disney+, Crunchyroll | Browser OS session where exposed | Extension for series/season/episode identity; never infer from generic player title alone |
| Plex, Jellyfin, Kodi | OS session where exposed | Explicit official server session API/webhook or plugin with scoped credentials |
| Podcasts/audiobooks | OS media metadata where exposed | Feed GUID/edition/chapter via user-approved integration; ambiguous audio stays unknown |
| Courses and lectures | Video playback where exposed | Extension identifies lesson and course; no grade or certificate automation |
| Manga, web novels, articles | No reliable native playback signal | Extension reading observations or explicit manual entry |
| PDF/e-reader | No universal native page-progress API | Opt-in supported reader integration or manual import |
| Games/other apps | Not a media-session guarantee | Trusted import/manual record; no general process surveillance |

Publish coverage per OS/app/version: candidate, fixture-tested, live-verified, unsupported or
regressed. A generic OS session gives metadata, not guaranteed site identity, actual video
coverage, reading position or remote playback location. Unsupported sources are not silently
claimed as supported. A browser session with no URL must not bypass a site blocklist; ask for
explicit browser-wide permission or require enrichment where site filtering is needed.

## 5. Rust architecture

Proposed workspace (not created yet):

- crates/omni-model: versioned observation, work, unit, occurrence, delivery, relation and receipt.
- crates/omni-capture: adapter trait, event normalization and bounded event dispatcher.
- crates/omni-windows and crates/omni-linux: platform-specific adapters behind cfg gates.
- crates/omni-tracker: monotonic state machine, identity, evidence and deduplication.
- crates/omni-ledger: SQLite migrations, transactions, outbox, graph, search and recovery.
- crates/omni-destinations: destination capabilities, auth, music/video adapter contracts.
- crates/omni-bridge: native messaging framing, pairing, explicit ownership and acknowledgements.
- crates/omni-cli: administrative commands and headless local archive tooling.
- apps/desktop: Tauri/Svelte shell, native tray, optional autostart, UI reads snapshots and invokes
  narrowly scoped commands. Share schema/fixtures with TypeScript rather than porting browser DOM
  connectors or duplicating product rules without conformance tests.

Prefer Rust with Tokio, windows-rs, zbus, SQLite/rusqlite and Tauri 2, subject to dependency and
license review. Go remains an alternative benchmark, not a second production core. Separate
platform capture and storage from GUI lifecycle; no always-rendered WebView when minimized.
Use an event-driven process per OS user, single-instance locking, bounded queues, adaptive
reconciliation only while sessions are active, no polling all processes. Autostart at login is
opt-in and revocable. Start at user privilege, no administrator requirement unless installer
operations explicitly need it. Target signed packages, reproducible manifests, SBOM and signed
updates; support platform package managers without competing updater processes.

## 6. Common capture and consumption protocol

Observation fields: schema version, capture source (OS/browser/official integration/manual),
source instance, app identity, session generation, sequence, observed UTC time and monotonic
elapsed duration, state (playing/paused/stopped/unknown), rate, position/duration optional,
title/artist/album/creator optional, media kind candidate and confidence, provider IDs if known,
optional sanitized URL with consent. Do not send thumbnails/audio/video or full page contents.

Per-session state machine: discovered -> allowed -> observed -> qualifying -> durable committed
-> optional delivery; pause, seek, source lost, metadata changed, cancel and recovery are explicit
transitions. Count elapsed played intervals, not only reported position. Track unknown duration
with configurable minimum evidence and honest unknown completion; do not fabricate percentage.
Music threshold proposal: eligible track length and configured listening time (e.g. half the track
or four minutes, whichever comes first, subject to destination rules). Podcasts and video use
their own policies; playback speed, advertisements, loops, skips, repeated tracks, sleep, wall-clock
jumps, multi-player activity and remote-device playback need separate tests. Never emit multiple
logical events because two providers report the same activity.

## 7. Desktop + extension deduplication and delivery ownership

A native Spotify session and an extension Spotify Web session might be different simultaneous
plays. Conversely Chrome OS metadata and a YouTube tab may describe the same playback. Match using
provider ID where available, source app/instance, overlapping time, normalized title/creator,
duration/position agreement and explicit pairing; title alone is insufficient. If confident, prefer
extension for web context and OS for observed playback state, preserve both evidence sources. If
ambiguous, keep separate candidates for review rather than merging unrelated media or auto-sending
duplicates. Same track replayed later is a new occurrence. Session IDs are not permanent work IDs.

Standalone desktop owns its SQLite ledger. Paired mode chooses one authoritative writer for
each source and destination account, transfers ownership with an acknowledged epoch, and does not
allow both to deliver the same occurrence. Browser uses IndexedDB buffer and retries unacknowledged
frames; desktop commits occurrence + outbox + receipt in one transaction before acknowledgement.
Disconnected extension may record locally but must hold paired delivery until reconciliation or
explicit ownership change. Do not silently replay old history on pairing. Reconnect/import is
idempotent. Never infer remote API success from a timeout; use destination idempotency/read-back
or mark uncertain for review. See [ledger ADR](LOCAL_LEDGER_AND_GRAPH.md) and [storage ADR](STORAGE_RECOVERY_NATIVE.md).

## 8. Desktop competitor parity and release plan

| Phase | Deliverable | Acceptance gate |
| --- | --- | --- |
| D0 | Rust workspace, common fixtures, capture CLI and Windows GSMTC spike | List sessions and show title/playback for a real Spotify desktop session and Chrome YouTube without extension; report failures |
| D1 | Linux MPRIS capture, multi-session state machine, SQLite journal and tray | Spotify or other compliant player and browser smoke tests; restart recovers committed entries; no account |
| D2 | Music metadata rules, allowlist/blocklist, local history, Last.fm/ListenBrainz destination feasibility | Correct tracks, pauses/seeks/repeats, offline retry, actual opt-in API test before support claim |
| D3 | Desktop UX, library, stats, edit/cancel, notifications, CLI, source diagnostics and backups | Fresh install-to-scrobble journey on both OSes, signed packaging and recovery drill |
| D4 | Browser bridge and dedupe; video destination capability routing | Both installed vs either alone; pair/unpair, duplicate and ambiguous sessions, offline reconnect |
| D5 | Podcasts/audiobooks, media server integrations, course and graph support | Category-specific identity/evidence and destination compatibility; local-only fallback |
| D6 | macOS spike, distribution, optional integrations and advanced Pano parity | Public API or explicit per-app evidence; no false universal support |

Pano parity backlog: source allowlist and app discovery, per-service toggles, remembered edits,
regex metadata cleanup, artist parsing, user cancel, optional notifications, source attribution,
time-period statistics, charts, local CSV/JSONL, themes, CLI, opt-in Discord presence. Media-control
actions (skip/mute) and social features are separate optional scopes, not part of passive MVP.

## 9. Verification matrix

- Rust unit tests for state transitions and interval math; adapter contracts using deterministic
  event traces; cross-language JSON fixtures for equivalent Rust/TypeScript rules.
- Integration test SQLite commit/rollback, crash between observation and commit, outbox replay,
  migration, corrupt backup and disk-full; verify no acknowledged local loss.
- Windows CI builds/checks/tests native adapter; use fake session provider for unattended CI.
  Linux CI uses private test D-Bus and mock MPRIS service; test owner restart and seek. GUI build
  alone is not real capture evidence. Real Windows/Linux interactive smoke test with user-controlled
  Spotify, Chrome, Firefox, VLC and a second simultaneous source; record OS/player versions and
  actual metadata fields without private listening history.
- End-to-end: install desktop alone, approve Spotify, play qualifying song, inspect history, close
  to tray, play another, restart app, export and restore. Repeat with browser only, both paired,
  same title across different sessions, ambiguous media, source loss and app exit.
- Benchmark idle CPU/RSS, event burst/drop recovery, startup/tray startup, storage growth, 100k
  history queries, backup duration, installer size, laptop sleep/wake and long sessions. Proposed
  idle CPU target below 1% of a core on named hardware, capture commit p95 below 100ms excluding
  network; measure rather than advertise until verified.
- No production token or private track history in fixtures. Platform permissions, denial, revocation,
  global pause, uninstall cleanup and source-level exclusions tested before release.

This roadmap changes the app's purpose from backup companion to independent capture client. It
does not assert implementation, app compatibility, native binaries or release availability yet.

Native media observation pilot: explicit single-app Windows GSMTC and Linux MPRIS source-only recorders, bounded local JSONL, preview/deduplicated import and independent deletion. No automatic provider writes or completion inference. Actual OS runtime and standalone desktop certification remain open; see docs/NATIVE_MEDIA_PILOT.md.
