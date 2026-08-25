# Changelog

All notable changes to this project are documented in this file. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
