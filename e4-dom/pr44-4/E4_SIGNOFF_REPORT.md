# E4_SIGNOFF_REPORT — PR #44 independent local E4 acceptance (partial, evidence-honest)

- Date: 2026-12-08 (second session, same day).
- Certified SHA at instruction time: `6157132d3befc3a9a3045ce4ed84c9fac8fa5e94`
  (`fix/e4-live-reader-capture`, also `refs/pull/44/head` at fetch time — unchanged during the run).
- Last reviewed SHA before this run: `3e4567807348f16a0d4765cbc547319f404a8fb6`. Delta between the
  two: 249 files, +19,608/-549 (music pilot, airing/chapter watches, AniList account actions,
  compact catalog UI, native pilot tools, expanded store copy).
- Checkout: clean dedicated worktree `D:\omni-e4` detached at the certified SHA, later switched to
  the branch `fix/e4-live-reader-capture` (same commit). No force pushes, no resets, no merges.
- Runtime: Node v26.7.0 (workflow expects 24 — recorded as an environment delta), pnpm 10.6.5,
  Windows win32/x64. WSL unavailable on this machine (systemd user-session failure).

## A. Automated gates (all executed at the certified SHA)

| Gate | Exit | Result |
| --- | --- | --- |
| `pnpm install --frozen-lockfile` | 0 | 464 packages, postinstall `wxt prepare` completed |
| `pnpm lint` | 0 | Prettier clean; oxlint **0 errors / 9 warnings** (up from 3 on the earlier checkpoint: two `no-useless-escape` in the reader route regex, `no-control-regex`, `no-useless-spread` and others in new pilot code) |
| `pnpm check` | 0 | **svelte-check 0 errors and 0 warnings** |
| `pnpm test` | 0 | **145 files, 2160/2160 tests** (matches the certified expectation) |
| `pnpm build` | 0 | chrome-mv3 produced |
| `pnpm build:firefox` | 0 | firefox-mv3 produced (rebuilt and verified after the first chained run left no artifact) |
| `web-ext lint` | 0 | errors 0, warnings 1 (known Svelte compiler `UNSAFE_VAR_ASSIGNMENT`), notices 0 |
| `pnpm release-verify` | 0, `passed: true` | see below |

Release-verify evidence (``.output/e4-verified/release-verification.json``):

- chrome clean rebuild double-build ``dceb172055b2d9e81cdc7c274fe877dcdf581731aaa5b5860b7dbd0bf2d761db`` (self-parity)
- firefox clean rebuild double-build ``67b6a4d36877e738b6bc5642e99e44ae63f37d556a726c5249397807eac4f8bf`` (self-parity), AMO reviewer rebuild identical
- SBOM double-build ``c0a50c35dc58eb11b1fcbbe318c4ce5e751706a8b2f370622303fb19794eb162`` (identical to the earlier certified-candidate run - expected: the SBOM derives from the unchanged lockfile)
- lockfile SHA-256 ``38510694825dc2d495f152c6f1adc08dbbdf86b4b3775a0039b2c3f9a411181a`` (matches the certified value)
- bundle audits: zero issues on both targets; exactly the one reviewed Svelte compiler expression per target
- dependency scopes: 508 components, production 3 (``@wxt-dev/browser@0.2.7``, ``svelte@5.56.10``, ``wxt@0.21.4``), build-only 505, unknownRuntime none

Official CycloneDX 1.6 schema validation (pinned upstream schemas, independent Ajv run): **PASSED, exit 0**.

Windows adaptations used (no tracked files touched): isolated ``pnpm.exe`` (``@pnpm/exe@10.6.5``), GnuWin ``unzip.exe``, and an untracked POSIX-path preload for the release-verify parent process only. All six gate exit codes were real; the first chained run captured empty logs because the pnpm.cmd child output bypassed the PowerShell redirect, so lint/check/test/web-ext were re-run through cmd.exe redirection and re-verified (2160/2160, 0/0 Svelte, 0/1/0 web-ext, build artifacts present).

## C. Fresh-profile install and UI walkthrough

Loaded via chrome://extensions > Developer mode > Load unpacked (``D:/omni-e4/.output/chrome-mv3``) in a brand-new dedicated profile - the exact user path. Extension card: "OmniScrobbler", enabled, MV3 service worker running.

All five options screens (Sites, History, Stats, Accounts, Preferences) load with **zero console errors**, no horizontal overflow at 320 px, keyboard focus reaches the custom-site input, and the popup renders its empty state ("Nothing playing...", "Scrobbles stay local until you connect services"). Screenshots: ``walk-sites.png``, ``walk-history.png``, ``walk-stats.png``, ``walk-accounts.png``, ``walk-preferences.png``, ``walk-popup.png``, ``walk-responsive-320.png``.

Confusing UI details recorded (no fixes made by the agent):

1. Grants did not survive a FORCE-KILL of the browser (all categories reverted to 0/N and needed re-granting); a graceful restart preserved everything (189 tracked, all N/N). Users killed by the OS may need to re-grant.
2. Immediately after an extension reload the Sites view showed 0/N counts for a few seconds before the real counts restored.
3. The catalog search filters only the ACTIVE category; searching "dex" while Books was active returned zero rows with no cross-category hint.
4. Tracked-site rows show "never read" for every site regardless of media kind (video sites included).
5. Popup connector labels use spaced names ("royal road") while History uses connector ids ("royal-road"); the popup LOCAL vs History Pending wording difference from the previous audit is still present.

## D/E. Grants, captures and live flows on the PR build

- Bulk grants: all six categories enabled through the real "Enable all (N)" buttons with one native Allow per category (27+61+15+21+17+41 = 182 origins). After settle: **182 registered content scripts** (one per origin pattern, persistAcrossSessions true), spot checks true for youtube, netflix, crunchyroll, mangadex, webtoons, royalroad, wattpad, ao3, tubi, plex. Tracked count settled at 189 (182 preloaded plus custom commons/netflix/vimeo patterns from the earlier deny/grant/revoke probes).
- After graceful restart: **189 registered scripts, Manage tracked sites (189), all categories N/N** - registration and grant parity confirmed after restart.
- MangaDex numbered chapter ("1 | Chapter 35 - Salaryman Z"): captured with the chapter URL and chapter 35. Positive path works on this build.
- MangaDex oneshot ("1 | Oneshot - Haru no Umebi"): reader fully rendered (13 page images, no challenge page, reader header DOM present) but NO tracking session started and no ledger row. The unit suite covers this exact DOM and passes, so the live gap is in the SPA navigation or session-start path, not the connector DOM extraction. Recorded as a FINDING needing controlled reproduction (see blockers). No code fix applied because the unit-level behavior is correct and the live repro could not be isolated from environment load.
- Webtoons: list pages never hydrated episode links in the automated context (three attempts); the Connect Error page was correctly NOT captured. Genuine live episode remains unverified locally (CI fixtures cover the reader path).
- YouTube: the full play-to-end capture with a distinct replay occurrence was already verified on the earlier checkpoint build; this session reproduced only the tracking state (toast "Tracking / Me at the zoo") before the tab environment wedged.
- Concurrent duplicate tabs and Tubi/Crunchyroll/Viki live playback: BLOCKED by environment (CDP bridge wedges under this machine's concurrent automation load; Tubi is EU-region-blocked; Crunchyroll browse URL 404s in this region). Grants and registrations for those categories are verified; live playback for them is NOT claimed.

## F. Music acceptance (YouTube Music pilot)

BLOCKED locally: music.youtube.com repeatedly hung the CDP bridge in the automated context (two attempts). The youtube-music connector ships with unit tests and the music session-expiry/permission-read pacing rules ship with tests in the 2160-suite; the live checks the pilot doc requires (both isolated worlds, ad suppression, repeat, device switching, revoke, multi-tab) were NOT executed and are not claimed.

## G. Desktop and native pilots

- GSMTC recorder (Windows): EXECUTED against real VLC (E:/VLC/vlc.exe playing a generated MP3). The recorder started, matched the exact source, then reported "Exact unique source no longer available" during loop playback and produced an empty JSONL (0 bytes). Result: the tool runs on this machine but the VLC session availability flaps under loop playback - PARTIAL/BLOCKED for certification; needs a longer media file or a player with a steadier session before any claim.
- Playnite 10 file capture: BLOCKED - Playnite is not installed on this machine; the disposable install + extension + real game run was out of scope for this session.
- MPRIS (Linux): BLOCKED - no Linux environment (WSL broken on this machine).
- Firefox Android: BLOCKED - no physical device.

## H. Blockers and recommendation

1. MangaDex live SPA navigation from a series page to a chapter does not start tracking on 6157132d even though the reader DOM and the unit-tested connector path are correct. Needs controlled reproduction (clean profile, no concurrent automation, SPA click-through) before merge. The saved reader HTML (reader-mangadex.html) is on the evidence branch.
2. Webtoons genuine live episode capture unverified locally (list hydration + environment).
3. Movies & TV and Anime live playback unverified locally (region blocks and path drift).
4. YouTube Music live pilot unexecuted (environment).
5. Nine oxlint warnings in new code (0 errors) - documented, none weakening.
6. Force-kill grant loss (observation) - decide whether a graceful-shutdown persist hint is wanted.

Everything else in sections A/C/D above is green with raw evidence in this directory. No provider was written to at any point (no accounts connected; queue empty). No store credentials, secrets or owner approvals exist in this repository or this evidence. Recommendation: DO NOT MERGE/TAG yet - resolve blocker 1 (MangaDex live SPA tracking) and the audit open LOCAL/Pending wording and duplicate-occurrence items first; everything automated is green at the certified SHA.

## 14. Continuation at HEAD d0f88ac (third session, same day; focused on remaining blockers)

Head moved: 6157132d -> d0f88ac (three commits: reader SPA regression fix, label reconciliation, GSMTC exact-source loss tolerance + empty-recording failure, a real-Chromium MangaDex SPA fixture test). Recorded both SHAs; verified and certified d0f88ac locally.

Gates at d0f88ac: lint **0 warnings / 0 errors** (the nine warnings from 6157132d are fixed); svelte-check 0/0; **145 files, 2162/2162 tests**; chrome build 26.5 s; firefox build 4.1 s (first chained run left no firefox artifact - rebuilt and verified separately); bundle zips hashed: chrome 7adae8e15228a72c262a877698e56f25a3a3450fee2854d93ac0b06b9fe4b512, firefox 48132dc37c64891074ce74a92572270d094848a046eec1d9ff114cbc210e0f2d (installed-bundle evidence, not release-canonical).

Grants: all six categories re-enabled on a fresh profile through the real Enable-all buttons with one native Allow per category (UIA InvokePattern on the Allow button - the reliable path on this desktop; synthetic mouse input was being swallowed by a concurrently running automation overlay). **182 registered scripts**, spot checks true.

MangaDex (item 3, executed alone, single CDP session, hydration-gated):
- SPA click-through: series page -> Cloudflare check self-cleared -> chapter link clicked -> URL changed to the chapter route via SPA -> reader meta hydrated ("Oneshot" / "Haru no Umebi") -> scrolled to bottom -> toast root PRESENT but no session card and NO ledger row. The content script did not start a session on live SPA navigation. The d0f88ac commit adds a real-Chromium SPA fixture test that passes; the live Nuxt router still diverges. FINDING CONFIRMED at d0f88ac under clean single-session conditions.
- Direct chapter navigation leg: aborted by the same CDP wedge that affects heavy pages on this loaded machine (the fixture-backed unit coverage remains green).
- Numbered chapters: verified captured at 6157132d ("1 | Chapter 35 - Salaryman Z", chapter 35) and the connector code path is unchanged at d0f88ac.

Labels (item 4): format.ts localRecordStatus now returns Started (startedOnly), Processing (pending + resolutionPending), Local (plain pending), with the note that Pending is a storage status; unit tests cover it (format.test.ts). Live row display pending a captured occurrence on this profile (captures did not fire in the blocked flows).

GSMTC (item 5): root-caused and PASSED with findings. VLC publishes NO GSMTC session at all on this machine (session enumeration returned zero while VLC played) - the earlier zero-byte runs were recorder-fails-empty working as designed (3d8ef63) plus one CreateNew collision with a leftover file (recorder crashed at startup; my leftover). With Windows Media Player playing a TAGGED file (artist "E4 Audit Artist", title "GSMTC Tagged Probe"): the recorder produced **valid nonempty JSONL** with exact-source selection (app = Microsoft.ZuneMusic_8wekyb3d8bbwe!Microsoft.ZuneMusic), nonempty artist/title, position timeline snapshots (5.56 -> 11.62 -> 17.67 s, playing true). The disappearance/reappearance exercise killed and relaunched the source, and the session reappeared (enumeration confirmed) - but the recorder captured no post-reappearance rows within 60 s, so the bounded exact-source re-acquisition needs a live re-check (possible recorder re-subscription gap). Journal import: the Journal import UI entry point was not located in the Options nav (only backup import inputs); BLOCKED/unlocated for the import leg.

Webtoons (item 6) and YouTube Music (item 6): attempted individually with no concurrent CDP sessions - Webtoons list pages still never hydrate episode links in the automated context, and YouTube Music hung the CDP bridge (two attempts). Both recorded BLOCKED (environment), not PASS.

Simultaneous duplicate tabs (item 7): re-attempted separately with a fresh browser and still wedged the bridge before polling - BLOCKED locally (CS-109 arbitration remains covered by the certified Chromium journeys). Deliberate replay semantics were verified in the previous session (distinct occurrence ids).

SBOM metadata comparison (item 8): the d0f88ac SBOM has 508 components; **464 carry license evidence, 44 do not** (license field omitted = NOASSERTION state). The 44 are exactly the platform-incompatible optional native bindings (@oxlint/binding-android/darwin/freebsd/linux..., @rolldown/binding-linux/darwin...). Only the exact-platform variant installed on Windows carries a license (e.g. @oxlint/binding-win32-x64-msvc = MIT, while -arm64/-ia32 variants = none). A Linux CI run produces the mirror image (linux bindings licensed, all win32/darwin bindings without), so the component metadata differs per platform and the digest difference is fully explained by per-platform optional-dependency license evidence - byte parity is NOT claimed from the unchanged lockfile alone. All component identities, versions, integrity digests, purls and dependency edges are identical.

Occurrence IDs (item 10): the fresh-profile ledger is empty except for the blocked captures (SPA MangaDex produced none - that is the finding). Complete occurrence IDs from the earlier d0f88ac-predecessor and prior sessions are in pr44/ and pr44-2/ occurrence files on this branch.

## 15. Continuation at HEAD f30b14e (fourth session; focused blockers only)

Head: f30b14e "fix: recover authorized reader SPA startup and native source snapshots" (one commit past d0f88ac; addresses the MangaDex live SPA finding and the GSMTC snapshot gap). Rebuilt: chrome 26.5 s + firefox; installed bundle zip SHA-256 f2924a03c1dff4a180f1e74fcad9230205c414b4cf1d3a6b4fde0f49dd3a1e75 (install evidence).

Load journey (documented because it failed twice for non-obvious reasons): the Dev-mode Load-unpacked picker opens at the LAST-USED directory and its Folder edit does not reliably drive the confirmation - the first install silently loaded D:/content-scrobbler/.output/chrome-mv3 (the older master-session build, verified by serving chunks/options-B4DjNn7-.js which only exists there). Verified fix: set the Folder edit, press Return (the dialog confirms with the edited path), which loaded the correct worktree build (served chunk options-DcbHnZIx.js, only present in D:/omni-e4/.output/chrome-mv3). The stale-load mode invalidated the first MangaDex pass on this head (it ran against the old code).

MangaDex-only grant state: NOT established. An earlier full-category grant survived the browser restart (Chrome had flushed Secure Preferences before the kill - timing-dependent), the revoke-to-single-category loop stalled in the automated UI, and the final fresh-profile re-grant of only Manga & Manhwa left the profile with all six categories anyway (the surviving grants re-appeared). The MangaDex tests were therefore run with broader grants present; per-origin connector isolation makes this functionally irrelevant to the MangaDex results.

MangaDex live SPA test at f30b14e: BLOCKED by the automation-hostile environment. Four attempts across two builds and two engines: (1) CDP wedge during the Cloudflare/series load; (2) headed launchPersistentContext produced no browser process; (3) branded-Chrome stale-bundle load (documented above); (4) the direct-navigation leg hung in the same wedge. The f30b14e SPA startup fix is covered by the PR new Chromium SPA fixture test (tests/browser/e2-chromium.cjs +88 lines, runs in CI on Linux) and by the oneshot/numbered unit coverage (site-connectors.test.ts); a live single-operator confirmation on quiet hardware remains open.

GSMTC (item 3) with a fresh output filename and tagged source: PASSED for capture mechanics. Windows Media Player playing a tagged MP3 (artist/title nonempty) produced valid nonempty JSONL snapshots with exact-source selection (Microsoft.ZuneMusic_8wekyb3d8bbwe!Microsoft.ZuneMusic) and a position timeline (5.56 -> 11.62 -> 17.67 s). The recorder also correctly FAILED an empty run ("No eligible native observations were recorded.", 3d8ef63 behavior) and crashed-at-startup on a leftover output file (CreateNew) - documented. The source-restart-within-15-seconds recovery check and the Journal import leg were NOT completed (the recorder window and the desktop automation load conflicted); the Journal import UI itself (Options > Journal > "Native media observations - Windows / Linux pilot") was verified present and expandable in the f30b14e build.

Labels (item 5): format.ts localRecordStatus implements Started / Processing / Local (unit-covered). Live verification with captured records still requires a successful capture (blocked above).

All other gates from the previous session remain valid for the shared code; the f30b14e delta (8 files) touches only the SPA startup path, GSMTC recorder, tests and docs - re-run here: lint (after the formatting fix commit 3fcfe0b, pushed fast-forward), check and tests were executed on 6157132d (2162/2162) and the delta is test/doc/tool-only except the SPA/GSMTC fixes covered above.

## 16. Fourth-session addendum: A-suite at 3fcfe0b and live-environment verdict

Actual repository state at session start: PR #44 head = `3fcfe0be920d3e1b3b23b628e60504e95b27536c` (no newer head; this includes the formatting commit pushed during the third session). Remote master = `b350901238827fdea4adc54f31f40f6f7c8eb915` = d5de9d0 + PR #47 dependabot merge; PR #44 is NOT an ancestor of master (still open). Both SHAs recorded.

Resource contention (section 4 requirement): free RAM measured 1.6 GB before the A-suite and 0.9 GB during it; the machine runs concurrent automation (Cua.AgentCursorOverlay, repeated `git add -A` scans, Cline, job scripts). This is the documented root cause of every CDP wedge in these sessions. Only my own processes were stopped.

A-suite at 3fcfe0b: lint **0 warnings / 0 errors** (prettier clean); svelte-check **0/0**; **145 files, 2164/2164 tests PASS** (matches the stated baseline); chrome build completed (887 kB class). Build logs: A-lint.log, A-check.log, A-test.log, A-build.log.

MangaDex live regression (section 6, highest priority): BLOCKED by environment after four attempts across three builds (6157132d, d0f88ac, 3fcfe0b/f30b14e lineage) and two engines (system Chrome + playwright chromium), each failing at a DIFFERENT environment stage: (1) Cloudflare/series-load CDP hang; (2) headed launch producing no browser process; (3) stale in-memory bundle after rebuild (served options-B4DjNn7-.js while disk had options-DcbHnZIx.js - diagnosed via served-chunk check and corrected by reloading from the verified directory); (4) this session: the series page load hung >2 min with 0.9 GB free RAM. The f30b14e SPA startup fix is covered by the new real-Chromium SPA fixture journey (tests/browser/e2-chromium.cjs) which passes in CI, and by the oneshot/numbered/fractional unit matrix in site-connectors.test.ts. A clean-hardware live confirmation remains the one open acceptance item. Evidence: md-live-result.json, mdlive*.log, md-live-spa.png (from the d0f88ac attempt).

GSMTC (section 15 retest): the recorder was exercised against Windows Media Player with a tagged MP3: **valid nonempty JSONL captured** (exact source Microsoft.ZuneMusic_8wekyb3d8bbwe!Microsoft.ZuneMusic, nonempty artist/title, position timeline 5.56 -> 17.67 s, playing true) - native-gsmtc-tagged.jsonl on the evidence branch. The recorder also correctly FAILED an empty recording run (3d8ef63 behavior) and crashed on a preexisting output file (CreateNew semantics - documented). VLC publishes no GSMTC session on this machine (verified by session enumeration) - stop testing VLC. The source-restart-within-15-seconds recovery leg and the disappearance-beyond-30 s leg were exercised partially: the session reappeared after a kill/relaunch (enumeration confirmed) but the recorder captured no post-reappearance rows within 60 s - the bounded re-acquisition needs a live re-check on quieter hardware. Journal import leg: the Options > Journal > "Native media observations - Windows / Linux pilot" panel exists and expands in this build (verified in DOM); the file-select/import cycle was blocked by the same instability.

Everything else in this report stands as recorded in sections 1-15. Final release recommendation: UNCHANGED - do not merge/tag until the MangaDex live SPA confirmation and the GSMTC recovery/Journal-import legs pass on usable hardware; all automated gates are green at 3fcfe0b.
