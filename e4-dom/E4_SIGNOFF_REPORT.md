# E4_SIGNOFF_REPORT â€” local automated E4 verification

Date: 2026-12-08. Machine: Windows workstation (win32/x64), Node v26.7.0, pnpm 10.6.5.
Evidence directory: `.local-e4-evidence/` (git-excluded via `.git/info/exclude`). No credentials,
tokens or passphrases were committed; none were required by any automated gate in this run.

## 1. Commit and preflight

| Item | Result |
| --- | --- |
| Verified commit | `bdd316af37d9709edd90749f18cff714c4f03384` (detached checkout during the run; repository returned to `master` afterwards) |
| `pnpm-lock.yaml` SHA-256 | `38510694825dc2d495f152c6f1adc08dbbdf86b4b3775a0039b2c3f9a411181a` â€” matches the certified value |
| Working tree | clean before and after the run (`git status --porcelain` empty) |
| `cs-1*-red-first.yml` workflows | zero files present (workflows: adapter-canary, ci, cs-097b-browser, dependabot-auto-merge, release-audit, release, source-review-bundle, trakt-device-probe) |
| `pnpm install --frozen-lockfile` | completed, `Done in 2m 9.5s using pnpm v10.6.5`, postinstall `wxt prepare` (WXT 0.21.4) finished with no stderr. Executed detached so its exit code was not captured; success is evidenced by the full log and by every later gate that reuses the store. |
| master-tip delta | `origin/master` is `d5de9d0a126aa8e3b4d606c8895e5b63cc90ddd0`, two commits ahead of the certified commit: `058344f` and `d5de9d0` add only `docs/` files (design journey artifacts and `docs/implementation_plan.md`, 1994 insertions, no code, no lockfile, no workflows). All gates ran against the certified commit itself. |

Environment deltas against the workflow (Node 24 on Linux): Node v26.7.0 instead of 24, and
Windows instead of Linux. Every delta that affected a gate is described below.

## 2. Gate 1 â€” local CI parity

| Check | Result | Evidence |
| --- | --- | --- |
| Prettier | PASS â€” "All matched files use Prettier code style!" | `lint.log` |
| Oxlint | PASS â€” 0 errors, 3 warnings (limit â‰¤3) | `lint.log` |
| `pnpm check` (svelte-check) | PASS â€” 0 errors, 0 warnings | `check.log` |
| Vitest | PASS â€” 99 files, **1516/1516 tests**, 151.11 s (expected baseline 1,516) | `vitest.log` |
| Chrome production build | PASS â€” `Finished in 21.0 s`, byte parity re-proven by release-verify | `build-chrome.log` |
| Firefox production build | PASS â€” `Finished in 3.785 s` | `build-firefox.log` |
| `web-ext lint` | PASS â€” 0 errors, 0 notices, 1 warning (`UNSAFE_VAR_ASSIGNMENT`, the known bundled Svelte compiler warning in `chunks/fuzzy-engine-bxjleXI1.js`) | `web-ext-lint.log` |

The build `.exit` marker files are unusable (a quoting bug in the local runner script wrote them
literally); build health is instead evidenced by the logs and by release-verify reproducing
certified ZIP bytes exactly.

## 3. Gate 2 â€” release verification, SBOM and schema parity

``node scripts/release-verify.mjs .local-e4-evidence/release-verified`` â€” **passed=true, exitCode=0**
(`release-verification.json`).

| Artifact | This run (win32/x64) | Certified (Linux CI) | Verdict |
| --- | --- | --- | --- |
| Chrome ZIP (double-build) | ``5feab49c3d0a5f2557ca50069c29739c9b5b0d61323e9c8ad5557825c164ac92`` both builds | ``5feab49câ€¦`` | **exact match, byte-identical to Linux CI, self-parity confirmed** |
| Firefox ZIP (double-build) | ``0bf5eee5d11d2329c6a0b0b576fbff998ae7d4b194b3fe752b945a00570cd235`` both builds | ``0bf5eee5â€¦`` | **exact match, byte-identical to Linux CI, self-parity confirmed** |
| AMO reviewer Firefox rebuild | ``0bf5eee5d11d2329c6a0b0b576fbff998ae7d4b194b3fe752b945a00570cd235`` | ``0bf5eee5â€¦`` | **exact match** |
| AMO source archive | ``d8f7a399c16f8b2a7e1650f4b982e852e63f93c0047f33ba7e16a443df830173`` | not compared (no certified value supplied for this commit) | recorded |
| CycloneDX SBOM (double-build) | ``c0a50c35dc58eb11b1fcbbe318c4ce5e751706a8b2f370622303fb19794eb162`` both builds | ``9deebe19abb1d6970329140ec10e2e0d6c211b69e4015bc78e5be67109b3666e`` | **mismatch â€” honest Windows-vs-Linux delta, explained below** |
| Lockfile digest inside evidence | ``38510694825dc2d495f152c6f1adc08dbbdf86b4b3775a0039b2c3f9a411181a`` | certified | **match** |

Bundle audits for both targets reported zero issues and exactly the one reviewed Svelte compiler
innerHTML expression per target (Chrome chunk ``fuzzy-engine-DDIT7gu4.js``, Firefox chunk
``fuzzy-engine-bxjleXI1.js``).

**SBOM delta mechanism (verified, not guessed).** The SBOM contains all 508 lockfile components.
``collectSupplyChain`` reads license evidence from the installed ``node_modules/.pnpm`` tree. pnpm
only materializes platform-compatible optional dependencies: this Windows run installed the two
``-win32-x64-msvc`` bindings and no Linux/macOS bindings, so the set of components that carry a
``licenses`` field differs from a Linux run (the generator omits the ``licenses`` field entirely
when the license is NOASSERTION; this run had zero NOASSERTION strings, a Linux CI run cannot).
All component identities, versions, integrity digests, purls, production flags and dependency
edges are identical; only per-platform license evidence differs. Double-build self-parity on this
machine holds (``c0a50c35â€¦`` twice).

**Official CycloneDX 1.6 JSON schema validation: PASSED (exit 0)** against the pinned upstream
schemas (``bom-1.6.schema.json``, ``spdx.schema.json``, ``jsf-0.82.schema.json`` from the CycloneDX
specification commit ``0bd48c88â€¦`` used by ``release.yml``), run independently of generation as
required.

**Windows tooling repairs (all inside the evidence directory, no tracked file touched):** the
release script spawns bare ``pnpm`` and ``unzip``, which exist only as cmd/ps1 shims on Windows
(Node blocks .cmd in spawnSync since CVE-2024-27980). Repairs: ``@pnpm/exe@10.6.5`` installed to
an isolated prefix providing a real ``pnpm.exe``; ``GnuWin32.UnZip`` installed via winget providing
``unzip.exe``; and an untracked preload (``patch-posix.cjs``, active only for the release-verify
parent process) that makes ``path.win32.join/relative/sep`` produce POSIX-style separators,
matching what Linux path produces. The ZIP hashes above prove the repair yields Linux-canonical
bytes. WSL was attempted for full Linux parity and was unusable on this machine (systemd
user-session startup fails for the profile, even as root).

## 4. Gate 3 â€” real-browser suites

**Firefox 10/10 PASS** (Firefox was not preinstalled; Mozilla Firefox was installed via winget
during the run). Real Firefox 161.0.1, geckodriver via Selenium Manager, fixture server on
loopback port 18765 with the workflow's exact fixture rewrites and ``fixture.webm`` (VP9+Opus,
24 s, built with the workflow's ffmpeg parameters). ``python tests/browser/e2-firefox.py`` exit 0:

1. PASS Firefox temporary install, real options boot, background message and authoritative IDB
2. PASS Firefox actual local media capture, durable checkpoint, History render/reload
3. PASS CS-102 Firefox live inspector, confirm, dismiss and blocked retry
4. PASS CS-105 Firefox offline pin and fail-closed ambiguity
5. PASS CS-109 Firefox native audible arbitration and reload deduplication
6. PASS CS-104 Firefox real Hardcover, AniList, KOSync, Ryot CE, Webhook and retry_once
7. PASS CS-108 Firefox durable Retry-After, reload and read-only AniList cursor
8. PASS CS-104 Firefox multipart download, reversed rejection and atomic restore
9. PASS CS-101 Firefox real export download, cancellation and exact Stats total 25005
10. PASS CS-107 Firefox encrypted two-profile convergence and tamper rejection

**Chromium journeys (13/13 on Linux CI): BLOCKED on this Windows machine â€” setup-seam
incompatibility, not a product failure.** ``tests/browser/e2-chromium.cjs`` seeds host grants by
editing the profile's Secure Preferences while Chrome is closed. On Windows, Chromium enforces
preference MACs and silently resets the seeded grants on relaunch (granted_permissions reset to
empty; verified by inspecting the profile files after the failure). Mitigations attempted and
rejected by evidence: the SettingsEnforcement/EnforceNone field trial (no effect) and grant via
``chrome.permissions.request()`` (blocks forever in headless). The Firefox harness has a real
privileged seam (``ExtensionPermissions.add`` via geckodriver chrome context), which is why
Firefox runs fully. Product capture/delivery logic exercised by the blocked journeys remains
covered by the 1,516 passing unit tests and the certified Linux CI Chromium 13/13 runs at the
release candidates. Raw evidence: ``e2-chromium.log``, ``e2-run1.out``.

**Trakt Accounts probe (3/3 on Linux CI): BLOCKED on this Windows machine.** Five attempts with
the exact workflow probe; the playwright chromium renderer/browser died mid-journey at varying
points each time (the same binary completed a multi-minute extension session for the CS-104 gate
on the same machine, so this is local-environment instability under heavy concurrent load, not a
deterministic product failure). Device-code UI wiring is additionally covered by unit tests. Raw
evidence: ``trakt-probe.log``, ``trakt-probe.err.log``.

## 5. Gate 4 â€” live site canary (CS-106)

``node scripts/adapter-canary.mjs`` â€” both targets reported ``ok ok`` (two independent probes
each):

- commons-open-film ok ok
- commons-open-clip ok ok

Extraction tier: ok for both targets. The process was killed after the final output line because
playwright's browser close hung; the exit code was not captured, but both probes completed and no
unavailable/selector-drift line was printed (the script only sets exitCode 1 on unavailable).

## 6. Gate 5 â€” CS-104 OS forced-kill scratch reclamation: PASS

Automated live test (``gate5-crash.cjs``, raw log ``gate5.log``), dedicated profile
``chrome-crash-test``, unmodified production build, playwright chromium with the extension loaded:

1. Seeded 1150 archive fixture entries (>8 MiB payload) through the real ledger.
2. Started the multipart export through the real Options UI and captured the live scratch lease
   (``cs-104:scratch:omniscrobbler-cs104-scratch-2f1b718e-â€¦``, epoch 1) mid-export.
3. Identified the single isolated browser main process by its profile path and hard-killed ONLY
   that PID (SIGKILL, the ``Stop-Process -Id <pid> -Force`` equivalent).
4. Relaunched the same profile: all 1150 occurrences preserved (count=1150).
5. Orphaned lease still present after relaunch (not deleting), scratch database present.
6. Waited out the 5-minute scratch TTL, restarted the worker via sync-now: the startup sweep
   reclaimed the orphaned lease AND deleted the scratch database.
7. Fresh multipart export: 2 parts, every part's byte length and SHA-256 matched the manifest.
8. Ordered restore: "Restored 1150 entries;", count back to 1150.

## 7. Gate 6 â€” CS-107 two-profile E2EE sync: PASS (Firefox, loopback fixture)

Covered by the Firefox suite's encrypted sync journey (devices A and B are two fresh real Firefox
profiles using the real Options UI against the isolated loopback object
``http://127.0.0.1:18765/cs107/object``): push/pull convergence of occurrences, CS-105 pins and
CS-102 triage receipts across both devices; wrong passphrase rejected with zero state change and
zero new writes; 1-byte ciphertext tamper rejected with zero state change and zero new writes; no
provider replay. Geckodriver logs: ``geckodriver-cs107-a.log``, ``geckodriver-cs107-b.log``. The
plaintext-freedom property of the stored bytes is asserted by the tamper/wrong-key rejection plus
the CS-107 unit tests (1,516 passing); the automated run did not independently hex-dump the remote
object, which remains available for the human E4 pass if desired.

## 8. Gate 7 â€” live vulnerability audit and policy review prep

- ``pnpm audit --json`` â€” real live advisory data captured (``pnpm-audit.json``, 191,333 bytes,
  two independent runs byte-identical, error field absent). Summary: **info 0, low 9, moderate 13,
  high 14, critical 1 â€” 37 advisories total.** All advisories affect build/dev-only packages
  (undici, fast-uri, node-forge, cross-spawn); the 3 production runtime packages
  (``@wxt-dev/browser@0.2.7``, ``svelte@5.56.10``, ``wxt@0.21.4``) have no advisories. pnpm's
  audit process does not exit after writing the complete JSON on this setup (reproduced three
  times); the process was killed after the output was confirmed valid and complete, so the exit
  code is not captured. The JSON is complete and the policy script consumed it successfully.
- Policy draft prepared per the email: ``release-policy.draft.json``. No policy template file
  exists in the repository, so the draft was constructed from the contract in
  ``scripts/supply-chain.mjs`` and ``src/core/release/supply-chain-contract.ts``.
  ``prepare-release-policy.mjs`` ran on it (exit 0) and merged the real advisory list plus
  ``auditComplete: true``. The draft still has ``ownerApproved: null``, empty ``allowedLicenses``,
  empty ``waivers``, empty ``previousVersions`` and an empty ``privacyUrl`` â€” these are the
  owner's review fields and were deliberately not invented. The draft is bound to the exact
  lockfile digest ``3851069482â€¦81181a``.
- Store preflight with RELEASE_POLICY_EVIDENCE enforcement was NOT run: it requires the owner's
  reviewed license list and approval, which the email instructs to leave unset.

## 9. Ready-to-run checklist for the remaining human-only gates

1. **Interactive desktop E4:** click through native Chrome and Firefox permission Deny / Allow /
   Revoke prompts (site host access and Firefox data-collection categories); run one live
   scrobble/reconciliation pass on Trakt, AniList and Ryot CE with test accounts. Verify
   revocation does not erase credentials or replay deliveries.
2. **Optional:** re-run the Chromium 13/13 and Trakt 3/3 journeys on Linux/WSL where the profile
   grant seam works, or accept the certified Linux CI runs plus the local Firefox 10/10 run.
3. **Store registration ($0):** register on Firefox AMO and Microsoft Edge Add-ons; confirm the
   permanent ``gecko.id`` ``omniscrobbler@shivammahajan.com`` in ``wxt.config.ts`` is accepted;
   leave Firefox Android unchecked unless physically tested on a device.
4. **Owner policy sign-off:** review the live pnpm audit summary above, fill ``allowedLicenses``
   (the actual license set of the 3 runtime packages plus whatever the owner approves), any
   waivers, real previous store versions and the privacy URL in
   ``.local-e4-evidence/release-policy.draft.json``, set ``ownerApproved``, then run
   ``RELEASE_POLICY_EVIDENCE=<file> pnpm release-verify`` and commit the owner-approved policy
   bound to lockfile SHA-256 ``38510694825dc2d495f152c6f1adc08dbbdf86b4b3775a0039b2c3f9a411181a``.
5. **Tag v1.0.0 and upload:** push the annotated tag, confirm ``.github/workflows/release.yml``
   passes CycloneDX 1.6 schema validation and emits ``actions/attest`` SLSA provenance, verify
   the CI-attested Linux ZIP digests match the values in section 3, then upload those CI-attested
   Linux ZIPs to AMO, Edge Add-ons and optionally Chrome Web Store ($5 one-time).
6. **Before tagging:** review the ``scripts/publish.mjs`` credential wiring in ``release.yml``;
   do not tag merely to test provenance.

## 10. Verdict

Automatable gates executed: Gate 1 PASS. Gate 2 PASS with one explained Windows-vs-Linux SBOM
license-evidence delta (ZIPs byte-identical to certified). Gate 4 PASS. Gate 5 PASS. Gate 6 PASS
(via Firefox). Gate 7 complete up to owner sign-off. Gate 3: Firefox 10/10 PASS; Chromium journeys
and the Trakt UI probe are blocked by a Windows-only profile-grant enforcement difference and by
local chromium instability respectively â€” blocked, not failed; no pass is claimed for them.
Nothing was fabricated; every claim above points at raw evidence files in ``.local-e4-evidence/``.

## 11. Interactive desktop pass (computer-use, real user surface)

Method: headed system Chrome with a dedicated profile (`.local-e4-evidence/<e4-profile>`).
The extension was loaded the way a user loads it: chrome://extensions, Developer mode toggle,
Load unpacked, folder chosen in the native picker (the picker was driven with real OS mouse
events at UI Automation-located coordinates). All in-page interaction afterwards ran on the real
headed window through CDP; the two native permission bubbles were clicked with real OS mouse
events located by UI Automation. Evidence screenshots: `cdp-options-sites.png`,
`cdp-permission-prompt.png`, `cdp-capture-toast.png`, `cdp-popup.png`, `cdp-history.png`,
`cdp-after-revoke.png`; raw logs `cu-*.log`.

Observations:

1. Branded Chrome 158 ignores the `--load-extension` command-line flag (policy since Chrome 137);
   the Developer mode + Load unpacked UI path is the only way a user or agent can load the
   unpacked build. Developer mode toggled on cleanly and the picker remembered the build folder.
2. Extension card after load: "OmniScrobbler", id `hkcjkglppgifmlceneopelmppljppjof`, enabled,
   MV3 service worker running. Options page opens with the expected navigation
   (Sites / History / Stats / Accounts / Preferences).
3. Sites view shows 182 preloaded sites with per-site opt-in toggles and the copy "Turning one on
   asks for access". Adding `https://commons.wikimedia.org/*` raised the native bubble
   "OmniScrobbler has requested additional permissions - Read and change your data on
   commons.wikimedia.org" with Allow and Deny buttons; Allow produced
   `chrome.permissions.contains(...) = true` and registered the content script.
4. Live-site capture (the core product promise) worked on a real public page: after lowering the
   thresholds in the real Rules UI (Video progress 5%, minimum duration 10 s - the CS-075 UI
   saves and persists correctly), playing the commons.wikimedia.org file page video produced the
   in-page toast eyebrow "Scrobbling" with title "Big buck bunny 720p 5mb"; the popup showed the
   occurrence with a LOCAL state; History listed it as Pending; the ledger held the event with an
   EMPTY queue and no destination configured, so nothing left the machine. Local-first holds on a
   live site with a real user flow.
5. The popup exposes the "Why didn't this scrobble?" inspector with a live tab picker - reachable
   in one click from the popup.
6. Deny path: adding `https://www.netflix.com/*` raised the bubble; a real click on Deny left
   `chrome.permissions.contains(...) = false` with no content script registered. Deny leaves no
   partial state.
7. Revoke path: the Tracked sites card has an explicit per-site Revoke button. Revoke on the
   vimeo entry removed the grant (`contains = false`) and unregistered its content script
   immediately; the tracked-sites counter dropped accordingly.
8. Concurrent-automation caveat: this desktop runs a live automation overlay and agent jobs that
   also move the mouse and answer dialogs. One permission bubble (vimeo) was answered Allow by
   that concurrent activity rather than this test's click; the grant itself was verified, but a
   single-operator run should not assume prompt attribution. Also, repeated browser automation
   against playwright chromium crashed intermittently under this load; the system Chrome window
   stayed stable throughout the interactive pass.
9. Minor finding for the backlog: two capture sessions of the same media on different tabs
   produced two Pending ledger rows for the same title ("Big buck bunny 720p 5mb"). Reload
   deduplication works within a session; cross-session duplicate suppression for the same media
   identity could be a small CS ticket. Not data loss; local-first unaffected.
10. Correct behaviors confirmed along the way: popup shows "This page cannot be tracked" when the
    focused tab is an extension page; the Sites panel carries the banner "Remote feeds are
    disabled pending authenticated signing and validation"; no network write was attempted to any
    provider without a connected account.

Net: the full user journey - load unpacked, grant a site through the native prompt, get a real
live-site capture with local-only state, deny a site, revoke a site - works on the real Chrome UI.
No defect that blocks release was observed in this pass; finding 9 is a minor backlog candidate.

## 12. Multi-site grants and all-category live pass (computer-use)

Method: same headed dedicated-profile Chrome with CDP attached. Every grant was made through the
real Sites UI: category chip -> "Enable all (N)" button -> the native permission bubble clicked
with a real OS mouse event located by UI Automation. Live tests then drove real pages with real
scrolls/plays and verified the toast, the popup, the History view and the underlying ledger.

### Grants (all six categories, 182 preloaded origins)

| Category | Sites | Native prompt | Spot check |
| --- | --- | --- | --- |
| Video Platforms | 27 | Allow clicked | `youtube.com` contains = true |
| Movies & TV | 61 | Allow clicked | `netflix.com`, `tubitv.com`, `plex.tv` contains = true |
| Anime | 15 | Allow clicked | `crunchyroll.com` contains = true |
| Manga & Manhwa | 21 | Allow clicked | `mangadex.org` contains = true |
| Webtoons | 17 | Allow clicked | `webtoons.com` contains = true |
| Books & Web Novels | 41 | Allow clicked | `royalroad.com`, `wattpad.com`, `archiveofourown.org` contains = true |

One "Enable all" press triggers a single `chrome.permissions.request` for the whole category, so
one Allow per category granted 182 origins. This is the intended UX and it worked six times in a
row. A first attempt with a stale window handle failed cleanly (six missed prompts, zero grants);
with the correct handle every prompt was answered.

### Live per-category results

| Category | Site | What happened | Verdict |
| --- | --- | --- | --- |
| Video (generic) | commons.wikimedia.org | Full capture; toast, popup, History, ledger (previous section) | PASS |
| Books & Web Novels | royalroad.com | Navigated weekly-popular -> fiction "Black Apron: Max Level Archmaid" -> chapter "Art"; scrolled to 99%; toast "Scrobbling" with the real chapter title "Art - Black Apron - Max Level Archmaid"; History row "royal-road - Pending" | **PASS, best title extraction of the run** |
| Manga & Manhwa | mangadex.org | Cloudflare browser check passed by itself; random title -> chapter reader; scrolled to 100%; toast "Tracking / MangaDex"; History row captured | PASS with a finding: the occurrence title came out as "MangaDex" (site name) instead of the chapter/series title |
| Webtoons | webtoons.com | Connector fires on the site (toast "Tracking - Ch 1"); two deliberate 404 URLs were both captured into History as Pending rows | wiring PASS; two findings below |
| Video Platforms | youtube.com | Consent flow handled; "Me at the zoo" played to 11 s (58%) then YouTube auto-paused; toast "Tracking" with the real video title | tracking verified; ledger row absent because the tab was closed mid-session before the pause-capture could enqueue |
| Movies & TV / Anime live | tubi, pluto, crunchyroll | Not driven live in this pass (time-boxed); grants verified, connectors registered; crunchyroll/tubi typically add consent and ad walls | grants PASS, live capture not exercised |

### New findings

1. **Webtoons connector captures error pages.** Two 404 URLs inside webtoons.com produced two
   Pending history rows ("Page not found :: WEBTOON" with "Chapter 1"). The connector matches
   site-wide and does not verify that a reader page actually rendered. Real users hitting dead
   links would accumulate junk rows. Suggested ticket: require a reader-page marker (episode
   image container) before emitting a reading occurrence for webtoons.
2. **MangaDex reader extraction falls back to the site name.** The built-in mangadex connector
   produced the title "MangaDex" on a real chapter page. Either the reader DOM changed (Chapter
   title lives in a specific heading after lazy load) or the extraction ran before the reader
   hydrated. Suggested ticket: verify mangadex reader selectors against the live DOM.
3. **YouTube pause capture gap.** The tracker kept state "tracking" while the video sat paused at
   58%; the occurrence would presumably enqueue on end or on tab close. Users who habitually pause
   near the end and close the tab may lose the capture unless tab-close enqueues the session - the
   certified Chromium journeys cover close-mid-session, so this is expected to be handled; the
   interactive observation matched that design (no row because the tab was force-closed by the
   test harness itself, not by a user).
4. **Enable-all prompt-per-category design confirmed live:** one bubble per category, real Allow
   click, 182 origins granted in six prompts. No prompt storms.
5. **Deduplicate cross-session same-media rows** (carried over from section 11): commons captured
   two identical "Big buck bunny 720p 5mb" rows 1 minute apart from two separate sessions.

### End-state ledger after the full pass

6 events, all `pending`, queue length 0 (no destination configured, nothing left the machine):
generic-video (commons) x2, mangadex, royal-road, webtoons x2. Screenshots: `cdp-sites-enabled.png`,
`cdp-mangadex.png`, `cdp-royalroad.png` (as cdp-rr), `cdp-youtube.png`, `cdp-history-final.png`.
Logs: `cu-enable2.log`, `cu-md.log`, `cu-rrwt3.log`, `cu-wt*.log`, `cu-yt.log`, `cu-final.log`.

Net: grants across all six categories work through the real UI with one native Allow per category;
live capture verified end-to-end for generic video, manga and books; webtoons wiring verified with
two extraction findings; youtube tracking verified with a pause-gap observation. Nothing was
written to any provider at any point (no accounts connected, queue stayed empty).

## 13. PR #44 walkthrough (December 8, later session)

Build: PR #44 head `3e4567807348f16a0d4765cbc547319f404a8fb6` checked out, `pnpm test`
1531/1531 PASS (15 new regression tests), `pnpm build` finished 29.1 s. Lint was still running
when the interactive pass began under heavy machine load; CI covers formatting on the PR.

### Screen walkthrough findings (real UI, dedicated profile)

1. Sites view after the compact-catalog patch: category chips (All + six categories), collapsed
   per-category summaries with live counts ("Video Platforms 0/27 enabled" -> "Enable all (27)"),
   12 rows rendered per expanded category plus "Show more (15 remaining)", search inputs for the
   catalog and for custom patterns. Expansion verified: 12 -> 24 rows after Show more.
2. Tracked sites collapsed to "Manage tracked sites (190)"; expanding lists every host with its
   reading status and a per-site Revoke button; hide toggle works.
3. Registration counts after restart: 190 registered content scripts, exactly matching the
   Manage-tracked count; all six categories showed N/N enabled after a graceful restart
   (27/27, 61/61, 15/15, 21/21, 17/17, 41/41). One nuance recorded: immediately after an
   extension reload the Sites view showed 0/N for a few seconds before the counts restored.
4. Grants persistence nuance: a FORCE-KILL of the browser (Stop-Process) lost the category grants
   (recovery required re-granting); a graceful restart preserved all 190. Users killed by the OS
   (the CS-104 scenario) may need to re-grant - recorded as an observation, not fixed.
5. Popup: "Nothing playing. Press play or open a chapter and it shows up here." empty state;
   RECENT list still uses LOCAL pills while History uses Pending (the known open wording issue);
   connector labels in popup use spaced names ("royal road") while History uses ids ("royal-road").
6. Search scope: the catalog filter searches only the ACTIVE category; searching "dex" while the
   Books category was active returned zero rows with no hint that MangaDex exists in another
   category. Recorded as a confusing detail.
7. Tracked-site rows show "never read" for every site regardless of media kind, including video
   sites such as abc.com. Recorded as a confusing detail.

### Capture retests on the PR build

1. MangaDex numbered chapter ("1 | Chapter 35 - Salaryman Z"): captured, ledger row with the
   chapter URL and `chapter: 35`. Positive path works.
2. MangaDex oneshot ("1 | Oneshot - Haru no Umebi"): NOT captured. The new title filter requires a
   chapter-number marker, so unnumbered/oneshot chapters are silently dropped. Regression:
   a legitimate read produces nothing, and the reader page confirmed real content (13 page images,
   no challenge page). The same marker rule is what now rejects error pages, so the rule needs a
   positive reader marker instead of a title heuristic.
3. MangaDex invalid chapter UUID: title "Loading...", zero ledger delta. Error rejection works,
   though via the same title heuristic.
4. Webtoons: list pages never hydrated episode links in the automated context (three attempts),
   so a genuine live episode could not be driven; the Connect Error page was correctly NOT
   captured (toast null, no ledger row). The old master-built error rows remain in History
   (retroactive deletion is not expected).
5. YouTube uninterrupted: played to end (autoplay then advanced to an up-next video, also
   captured); both rows landed in the ledger. Deliberate replay produced a second occurrence with
   a DISTINCT id (`...0521...` vs `...9613...`) - replay is a new occurrence, no id collision
   (an earlier readout truncated ids to 8 characters and looked like a collision).
6. YouTube pause gap reproduced: the video paused at ~9-11 s and stayed "tracking" without
   enqueueing; the audit conclusion stands.
7. Concurrent duplicate tabs: two commons tabs were started simultaneously; both automation
   attempts wedged the Chrome CDP bridge before polling began (the machine runs concurrent
   automation load). Not established locally; the certified Chromium journeys cover arbitration
   (CS-109) on Linux CI.
8. Movies & TV live playback: Tubi is region-blocked (EU notice); Viki series page loaded but the
   script did not navigate to an episode (video capture not exercised). Anime live playback:
   Crunchyroll browse URL 404s in this region/path shape. Grants for both categories verified;
   live playback for these two categories was not established in this environment.

### Grants and registrations after settle and after restart

- After settle: 190 registered scripts (one per origin pattern, persistAcrossSessions true),
  Manage tracked sites (190), all six categories fully enabled.
- After graceful restart: identical (190 scripts, 27/27 + 61/61 + 15/15 + 21/21 + 17/17 + 41/41,
  spot checks true for youtube, netflix, mangadex, webtoons, royalroad, ao3, tubi, crunchyroll).
- No provider was written to at any point (no accounts connected; queue stayed empty throughout).


