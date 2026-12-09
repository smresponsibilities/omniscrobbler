# Competitor parity: local engineering and release certification

Scope: PR #44, branch `fix/e4-live-reader-capture`, base `master`. Do not merge or tag until
the gates and actual-service evidence below are reviewed. This is a capability checklist, not
a claim that all 183 catalog rows work in production.

## Evidence already established

- Checkpoint `8ff9c64c`: all four workflows green, 2,028 tests, both installed-browser fixtures.
- Diagnostic checkpoint `5e1c8e1c`: 2,036 tests, 107 files, no Svelte warnings/errors, builds.
  `dd74e81e` applies exact formatter changes and restores the permanent CI gate.
- Native Firefox arbitration regression (secondary muted start) passed at `6b8f72a0`.
- The later commits add theme selection, fullscreen-container toast relocation,
  Vimeo/Twitch VOD resume links, explicit AniList next-airing lookup, digest notifications.
  These are implementations, not live-site certification.

The diagnostic run at `29c6644b` passed 2,045 tests, 110 files and zero Svelte warnings/errors;
Firefox fixture passed. Release audit rejected the new optional notification permission, and
Chromium timed out locating the collection filter. `94297944` corrects the permission/disclosure
contract and restores CI; the subsequent commit adds explicit select labels. Both fixes still
require exact-head verification.

## Local agent: first run

Use a clean worktree of the latest PR head, not master, and a fresh disposable browser profile.
Run `pnpm install --frozen-lockfile`, `pnpm lint`, `pnpm check`, `pnpm test`,
`pnpm build`, `pnpm build:firefox`. If the temporary diagnostic formatter step is still present,
apply the exact printed patch to the branch and restore the permanent workflow from `dd74e81e`.
Never weaken an assertion or remove a gate to make CI pass. Re-run all workflows.

## P0: live capture and delivery

- Use real Chromium and Firefox profiles; install built extension, grant one origin at a time,
  deny and revoke grants, restart the MV3 worker, navigate SPA routes and reload mid-playback.
- YouTube ordinary video, Shorts (5s+), live stream, ad, preview and player transition: starts
  are local-only when below configured minimum or live; no fabricated percentage or completion.
  Confirm ad/preview and muted secondary player do not create false history.
- Netflix, Crunchyroll, Vimeo, Twitch VOD and Twitch live: verify actual content player, reliable
  title and source ID, correct episode, position, pause, seek, rewatch, multi-tab arbitration.
  Unverified short/live support outside YouTube must remain gated; do not globally lower the threshold.
- MangaDex, Webtoon, Royal Road, AO3 and a permitted generic reader: visible reader only,
  hidden tab dwell excluded, same-unit reload, decimal chapter, rapid next/previous, chapter
  completion never marks an entire book finished.
- Actual provider tests require disposable test accounts and explicit approval for each write.
  Check local ledger against remote state and receipts. No real account writes just to demonstrate
  functionality. Preserve a trace of endpoint, redacted payload, outcome, and event ID.
- Catalogue render count is not live coverage. Update SITE_COMPATIBILITY for each real verified
  site and browser, with date, source evidence, and limitations.

## P1: matching, resume and provider integrations

- Episode rules: create a hostname + exact raw title + source season mapping from 40–52 to 1–13
  in season 3. Playback episode 42 becomes S3E3 with captured episode 42 preserved; wrong title,
  host, season, conflicting range, old or already delivered event never changes. Review the
  destination's actual numbering before sending. This is user-defined mapping, not a global
  anime numbering database.
- Confirm per-item saved-match removal, title edit on Started, notification blocking and
  persistence, no synthetic page click, no duplicate delivery.
- Continue links: check actual YouTube, Vimeo and Twitch VOD seek behavior and exact source
  identity. Other sources reopen at the page; no generic programmatic seek or cross-source
  progress transfer is claimed. Do not seek on a different title, an ad or an unknown player.
- Library AniList next episode: confirmed anime ID only, explicit user check, no credentials or
  title/history in request, verify actual air time and no-schedule/429/revoked permission paths.
  Automatic polling, chapter discovery and cross-provider release calendars remain unimplemented.
- Edition-aware book resolution remains engineering work: inspect Hardcover/NeoDB real search
  schema, exact ISBN/edition identity and explicit work-vs-edition confirmation. Never infer
  whole-book progress from chapter percent. Add fixture schema tests before live writes.
- Provider Now Playing remains engineering work: Trakt stop can create history independently of
  sync/history. Design a single occurrence-owned lifecycle, explicit opt-in, start/pause/stop,
  durable receipt and deduplication; test worker suspension, cancellation, expired tokens,
  network uncertainty, pause/resume and rewatch against disposable account. Do not layer a
  second completion write over the existing queue. Preserve existing default local-first mode.

## P2: UI, import, notifications

- Library: tags, case-insensitive collection filter, favourites, rating, note, date, persistence,
  tag-only entry, deletion and independent history clear. Confirm no provider writes.
- History: combine source hostname, type, date, title and status across 50+ rows; clear filters;
  cancel vs started vs completed distinction, corrected title, empty results and pagination.
- Netflix CSV and YouTube Takeout JSON: preview, malformed input, duplicate, separate repeat view,
  delete. No credentials/URLs in imported YouTube rows, no changes to verified history or queue.
- Theme: system/light/dark, existing popup and options live update, reload persistence,
  cross-window changes, contrast and reduced motion.
- Digest: off by default, native optional notification permission, deny/revoke, no duplicates
  across worker restart, empty period skipped, Monday UTC and month boundaries. Only counts in
  OS notification. Check actual icon and notification delivery on both desktop browsers.
- Fullscreen: normal playback, container fullscreen before and after notice, exit, keyboard
  focus and undo deadline; native video fullscreen can exclude DOM overlays and must be
  recorded as a limitation. Test PiP separately. No claim of native video overlay support.
- Screen reader labels, 200% zoom, 320/360px widths, reduced motion, keyboard-only actions,
  focus on dialog/confirmation, all colour modes. Attach screenshots and report exact failures.
- Provider-synchronized ratings/favourites and more import formats remain separate features;
  local rating must not silently become a provider mutation.

## References and decision rules

Pano: interactive notifications and correction rules; existing regex editor is already shipped.
Web Scrobbler: Now Playing lifecycle and reusable corrections.
MAL-Sync: episode mappings, resume and airing schedule integrations.
Kenmei: chapter discovery and reading lists.
Trakt/Plex: provider-side progress and scrobble lifecycle.

Do not rebuild the existing statistics, heatmaps, streaks, sync, receipts or personal library.
Use source-scoped fixtures and explicit permissions. Report PASS, FAIL, BLOCKED and NOT
IMPLEMENTED separately, with exact SHA, browser/version, screenshots, sanitized network evidence
and command outputs. No merge until the owner approves the evidence.
