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
