# E4_SIGNOFF_REPORT — PR #44 fifth local session (live acceptance continuation)

- Date: 2026-12-09/10 (fifth session, continuing the four earlier incomplete sessions).
- Tested commit: `3b903533344d4ac37bd7ed5812a39def0a09cdb5` (`fix/e4-live-reader-capture`, pushed;
  remote PR #44 head updated from `646c9b1` by exactly one commit, see "Code change" below).
- Base candidate supplied at session start: `646c9b1c3ab291a085e698f8d842b4f8c7f93c29`
  (fast-forwarded from local `3fcfe0be`; remote master `b350901238827fdea4adc54f31f40f6f7c8eb915`
  unchanged; no force pushes, no merges, no tags).
- Runtime: Node v26.7.0 (CI uses 24 — recorded delta), pnpm 10.6.5, Windows PowerShell 5.1
  (5.1.22621.6133), Chrome 158.0.8127.108, one dedicated profile
  (`D:\omni-e4\.output\e4-evidence\prof-live`), one operator, CDP port 9222.
- Free RAM at session start 2.0 GB; a transient System.OutOfMemoryException occurred once while
  reading a MangaDex tab under full-RAM pressure; all heavy work was kept sequential afterwards.

## Code change (one targeted fix)

`3b90353 refactor: prefer startsWith in reader route check` — oxlint
`unicorn(prefer-string-starts-ends-with)` warning introduced by the `1bff6ba` SPA recovery code
(`scrobbler.content.ts:506`). One-line, behaviour-identical. Verified with targeted vitest
(`site-connectors.test.ts` 33/33, `native-media-import.test.ts` 3/3, `cs-097a-host.test.ts` 8/8),
`prettier --check` and `oxlint` (0 warnings/0 errors on the file). Full A-suite was not rerun:
exact-head CI at `646c9b1` had check/verify/accounts green (chromium/firefox still pending at that
SHA) and the delta to the fully-green `3fcfe0b` is small; CI was not re-triggered by this push.

## Installed bundle identity (verified end-to-end)

- Source SHA: `3b903533344d4ac37bd7ed5812a39def0a09cdb5`; build finished in 85 s (build-live.log),
  total 888.54 kB, artifacts written 01:50:44–01:50:58 local.
- Loaded unpacked from `D:\omni-e4\.output\chrome-mv3` (developerPrivate.getExtensionsInfo:
  location UNPACKED, path exact, state ENABLED, 0 errors), extension ID
  `mjancgodgcmcfapfabgobeeamenighom` — identical to the ID recorded in earlier sessions for the
  same path (path-derived, so identical path = identical ID).
- Served bytes verified: `fetch('chunks/options-Bh6ZAB3N.js')` from the extension origin hashed to
  `36f127360600c7fa37b8c0aa00e672a197b0e14069d52f6223adf59a7f23ae6f`, byte-identical to the disk
  SHA-256. background.js `A7FE5C4D67B6E0D9…` (16-hex prefix), scrobbler.js `D64BD1C9EE210246…`.
- Manifest 1.0.0 MV3, permissions storage/alarms/scripting/identity/activeTab, optional
  notifications, optional_host_permissions.

## Environment finding (recorded, not a product defect)

Chrome 158 under automation (`--remote-debugging-port=9222`) never opens native file/folder
dialogs in this environment: `developerPrivate.loadUnpacked` left its promise pending without a
dialog, a CDP trusted click on the real "Load unpacked" button reached the handler (listener
counted the click) but produced no dialog, and the same was reproduced on a control Chrome
instance without a debug port using a real OS-level mouse click on a `data:` URL file input.
The folder picker opened normally for the human operator, so the extension was loaded manually.
Consequence: file-picker-dependent automation must fall back to the operator; all other CDP
automation (options UI, real site tabs, JS confirm dialogs via `Page.handleJavaScriptDialog`)
worked reliably once RAM was kept above ~1 GB free.

## A. Actual-file native import (mandate section 5) — PASS

Input: `e4-dom/pr44-4/native-gsmtc-tagged.jsonl` from evidence branch `d0e5ff3` (four real Windows
Media Player observations, copied to `import-good.jsonl`). Fresh profile (Journal store empty at
start; storage keys before: ledgerRev, siteAccessRecovery, trackedSiteIntent only).

| # | Step | Result |
| --- | --- | --- |
| 1 | Select the 4-row JSONL | preview "4 new of 4 observations", Import enabled (02-good-preview.png) |
| 2 | Click Import native observations | "4 observations imported." + 4 rows rendered with real tags (E4 Audit Artist — GSMTC Tagged Probe · ZuneMusic AUMID · Playing · 5/11/11/17 of 300 s) (03-good-imported.png) |
| 3 | Storage delta | only `imports:native-media:v1` changed; provider queue, receipts, ledger untouched |
| 4 | Reload Options | "4 native observations" persists (04-after-reload-persisted.png) |
| 5 | Same file again | "0 new of 4 observations", Import disabled (05-duplicate-preview.png) |
| 6 | History view | heading renders, no new rows (06-history-unchanged.png) |
| 7 | Empty JSONL | visible error "Invalid file, identity conflict or storage limit." (07-empty-error.png) |
| 8 | Malformed JSONL | same visible error, count unchanged (08-malformed-error.png) |
| 9 | Conflicting identity (same source/app/at, position 42.5) | same visible error, count stays 4 (09-conflict-error.png) |
| 10 | Whitespace-only title/artist | same visible error, count stays 4 (10-whitespace-error.png) |
| 11 | Clear native observations | real `window.confirm` dialog captured via CDP, correct text, accepted; "Local native observations cleared."; storage key back to null; other keys untouched (11-cleared.png) |

Logs: import-test.log (full sequence), error-steps.log (error + conflict + clear rerun).
No provider queue rows at any point (`queueRows: 0, receiptRows: 0`).

## B. MangaDex live (mandate sections 6–7) — PASS for the executed cases

Preconditions (all established before navigation, recorded in md-preconditions.txt):
- Production bundle verified above (exact SHA, served chunk hash equal to disk).
- `await chrome.permissions.contains({ origins: ['https://mangadex.org/*'] })` → `true` — granted
  through the real Options → Sites toggle (checkbox → `permissions.request` bubble → Allow
  approved by the operator at the machine; no preference editing, no synthetic approval).
- `(await chrome.scripting.getRegisteredContentScripts()).filter(...)` → one script,
  id/matches `*://*.mangadex.org/*`, `persistAcrossSessions: true`.
- Reader URL `https://mangadex.org/chapter/88c830d7-2892-45a5-9e8c-b26ce590d605` (Haru no Umebi
  oneshot) loaded in a foreground tab: no Cloudflare challenge this session; `visibilityState`
  visible; reader header, chapter meta ("Oneshot"), series "Haru no Umebi", nonempty page images
  (3–5 `img[src]` at all sampled instants); toast host present.

Executed live checks:
1. Direct chapter load → History row "Haru no Umebi - Oneshot MangaDex · 1 min ago · Last position:
   1% · Started". Normalized oneshot title, no fabricated numeric chapter. Occurrence ID
   `01a25c9d-78b1-7575-acf7-bae746a1b941` (UUIDv7, ledger `events` store, single row).
2. Page turns (ArrowRight through the real paged reader, pages 1→79): progress 1% → 4% → … →
   completion; the SAME occurrence ID persisted across every transition (stable full ID).
3. Completion after threshold: History row changed Started → "Local · Edit title/type · Edit"
   (13-history-local-completed.png). Reading completion safeguards applied to the oneshot.
4. Provider boundary: after completion `queueRows: 0, receiptRows: 0` — no provider writes.
5. Series→chapter SPA navigation: clicked the real oneshot link in the series UI
   (`a[href^="/chapter/"]`). Toast showed "Tracking · Haru no Umebi - Oneshot"; the arbitration
   engine kept the SAME occurrence (same tab, same canonical key, no `explicitReplay` signal —
   designed behaviour at `arbitration-engine.ts:161–175`, where a distinct ID requires
   `explicitReplay === true`, a video-replay signal). No new event, no duplicate ID.
6. New-tab direct navigation → DISTINCT occurrence `01a25ca2-d60f-7336-9744-acc9e85112e9`;
   History shows two rows: new "Started · Last position: 1%" and the earlier "Local"
   (14-history-two-occurrences.png). This is the "deliberate replay gets a distinct full ID" case.
7. Reload (same tab, page /2): still exactly 2 events — reload does not duplicate an occurrence
   (matches the arbitration regression "does not duplicate a completed occurrence…").
8. Permission revocation through the real Sites toggle: `contains` → false, registered scripts →
   0. Ledger stayed at 2 events afterwards; the revoked tab produced no new rows (capture stopped
   at the validation layer). Observation (cosmetic, documented): the already-rendered page toast
   remains on screen until the page navigates — the background route stays authoritative and the
   toast is a UI hint only, as specified in R2_R4_PILOTS.md.

Not executed live this session (bounded out by time/RAM, unit coverage stands): numbered and
fractional chapter capture on a real MangaDex chapter (33 connector unit tests including
fractional/oneshot cases pass at this SHA), and the loading-shell rejection on the live site
(connector requires nonempty `img[src]` + reader header + valid counter ranges — unit-covered; no
reproducible live shell was available). These remain open for the next session.

## C. GSMTC reacquisition (mandate section 8) — PASS

Windows PowerShell 5.1; fresh 4-minute tagged MP3 generated for this session
(`e4-reacquire-probe.mp3`, title "E4 Reacquire Probe", artist "E4 GSMTC Audit").
AUMID confirmed live via WinRT enumeration before recording:
`Microsoft.ZuneMusic_8wekyb3d8bbwe!Microsoft.ZuneMusic` (exact match to the previously verified
identifier). Player started before the recorder; unique output file
`gsmtc-d53c3ffb643c44f5abb52c3b499138b6.jsonl`; recorder PID 6920.

| Leg | Result |
| --- | --- |
| Multiple valid snapshots | 36 rows total, 5 s cadence, positions advancing, playing=true |
| Pause | rows flip to playing=false with frozen position (68.16 s twice) |
| Resume | playing=true, position continues from the paused value |
| Seek | position moved ahead of wall-clock (+4.6 s over elapsed in a controlled probe) |
| Close player | UTC 2026-12-09T21:13:56.245Z recorded (gsmtc-close-timestamp.txt); session enumeration empty |
| Relaunch within 15 s | relaunched 21:14:04.290Z (8.0 s), status Playing |
| New rows from the SAME recorder | 5 rows with `at` after relaunch (21:14:08.5Z onward), position restarted 0.006→18.66, recorder PID unchanged |
| Recovery message | `Selected source recovered; new snapshot recorded.` (after `WARNING: Selected source temporarily unavailable; no observation recorded.`) |
| Disappearance > 30 s | second close 21:14:36.748Z; recorder stopped with `Selected source did not recover within 30 seconds; recording stopped.`, wrote "Recorded 36 native observation(s).", exited cleanly; no rows after disappearance; never switched apps |
| Empty recording fails | no player running, fresh output: `Recorded 0 native observation(s).` + terminating error `No eligible native observations were recorded.` |
| Preexisting output rejected | `CreateNew` open threw on the existing file (exit 1) |
| Whitespace-only metadata | importer live-rejected (section A #10); recorder guard is the source-level fix from `1bff6ba` (unit-covered); no live whitespace-tag session was fabricatable |

Reacquisition is now verified by actual rows from the same recorder process, not merely by
independent session enumeration. Logs: gsmtc-recorder.log, gsmtc-empty.log.

## D. Music delivery UI (mandate section 10) — UI-BOUNDARY PASS, live writes NOT performed

Journal panels verified in the installed bundle (buttons listed with their disabled state):
- ListenBrainz delivery: "Send one qualified locally observed listen…", "Optional automatic
  session: new qualified listens only, at most one request attempt per 15…", "Separate background
  session: credentials are held in trusted browser-session memory…", "0 durable delivery
  attempt(s)"; controls Allow ListenBrainz access / Allow tracker data access / token input /
  Validate account (disabled) / Submit selected listen (disabled) / Start automatic delivery
  (disabled) / Authorize background delivery (disabled).
- Last.fm delivery: identical structure with its own "Allow Last.fm access", own API-credential
  requirement, own "0 durable Last.fm attempt(s)" counter — independent provider ownership.

Automatic delivery is implemented for both providers (open-Journal and separately authorized
browser-session background modes); reporting it NOT IMPLEMENTED in earlier sessions was wrong.
Without owner-approved real accounts or fixture credentials no session was started, so stop
controls, expiry, interrupted-stop recovery and same-provider contention were verified at their
mocked regression level only (documented in PLAN_RECONCILIATION.md); no provider writes were made.

## E. Remaining open (accurate status)

- Real Webtoons episode, accessible Movies & TV / anime provider, real YouTube playback + replay,
  concurrent duplicate tabs, real YouTube Music: not executed this session (operator- and
  RAM-bounded); still open.
- MangaDex numbered/fractional live capture and live loading-shell rejection: open (unit-covered).
- Playnite 10, Linux MPRIS, Firefox Android: environment absent — BLOCKED, unchanged.
- E4.1 process interruption, E4.4 real provider acceptance, E4.5 approved two-profile sync,
  E4.6 store-policy evidence: owner-controlled, unchanged.
- Exact-head CI for `3b90353` must complete before merge; `646c9b1` had check/verify/accounts
  green, chromium/firefox pending at session start.

Evidence files: screenshots `shots/01–14`, recorder + test + build + lint logs, import JSONL,
precondition and close-timestamp notes — all in `e4-dom/pr44-5/`. No secrets, tokens or personal
data are included; the probe MP3 tags are synthetic.


