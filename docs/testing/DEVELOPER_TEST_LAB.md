# Developer testing lab — first slice

This is a developer-only command line, not a store feature or a live acceptance certificate. It uses Node built-ins and the existing fixture server. No dependency additions, credential changes or provider writes.

## Focused local operator workflow

From the dedicated clean worktree with Node 24 and pnpm 10.6.5:

```powershell
pnpm lab doctor chrome --expected FULL_CANDIDATE_SHA
pnpm lab build chrome --expected FULL_CANDIDATE_SHA
pnpm lab verify chrome --expected FULL_CANDIDATE_SHA
pnpm lab probe-script chrome --expected FULL_CANDIDATE_SHA
```

1. Use a dedicated browser profile; close other automation normally. Never kill unrelated processes or delete Git locks. The doctor reports free RAM, disk, Git status/lock, Node/pnpm, browser/tool availability and process counts. The 1.25 GiB RAM/2 GiB disk limits are conservative preflight estimates, not guarantees. Browser version and actual active-profile ownership are still manual.
2. Load the absolute candidate `.output/chrome-mv3` directory manually if the folder picker does not open under automation. Inspect the actual unpacked path in chrome://extensions (do not publish local paths).
3. Open the installed extension's Options page, open its developer console, inspect and run the generated probe script. It reads and hashes the extension's own packaged files only; it does not access history, credentials, pages or providers. Save its one JSON output line to `.output/omni-test/runtime.json`. Run:
   
   ```powershell
   pnpm lab verify chrome --expected FULL_CANDIDATE_SHA --runtime .output/omni-test/runtime.json
   ```

Only this last result verifies served bytes match the stamped local artifact; plain verify checks disk only. A report expires after ten minutes. A different loaded directory with identical bytes is indistinguishable by hashing, so manually inspect the directory/profile too. This is not an authenticated attestation or proof of a running in-memory worker's code; reload the unpacked extension and its Options page before the probe. Rebuild after every source change. The build stamp is outside the extension directory and excluded from store artifacts. No production source is modified by the CLI.

If the build fails, the stamp is invalidated. The lab uses an exclusive local build lock; if interrupted, first establish that its owning process is gone before manually removing only the lab lock. Never delete a Git index lock automatically. The doctor is read-only; it can accept `--profile DIR` to check a Chromium SingletonLock.

## Existing fixtures and safe provider simulation

```text
pnpm lab fixtures
pnpm lab fixture chrome --media PATH_TO_SYNTHETIC_WEBM
pnpm test:lab
```

The fixture server binds only to 127.0.0.1:18765, serves existing synthetic routes and exposes its existing evidence endpoint. Stop it with Ctrl+C. It does not reconfigure a production extension. The existing browser CI creates an isolated loopback-transport build and denies non-loopback requests; keep that boundary. Never load a fixture build into the user's normal profile or use real provider credentials.

Existing Chromium journey already exercises cancel, successful delivery, lost acknowledgement, uncertain receipt and duplicate suppression through production delivery code with redirected transport. Firefox exercises real GeckoDriver journeys. Reuse these before adding another browser framework. A dedicated isolated fixture-build launcher, focused browser-journey selection, redacted capture inspector and profile provisioning remain next slices.

## References and scope

- Chrome extension E2E: https://developer.chrome.com/docs/extensions/how-to/test/end-to-end-testing
- Persistent Chromium context and extension ID discovery: https://playwright.dev/docs/chrome-extensions
- Web Scrobbler connector development: https://github.com/web-scrobbler/web-scrobbler/wiki/Connectors-development
- MAL-Sync build and per-site implementation: https://github.com/MALSync/MALSync/wiki/Build

Keep synthetic and live evidence distinct. The fifth E4 session verified a real Chrome path and served chunk hash by hand; this lab makes the byte check repeatable. It does not grant permissions, assert live compatibility or certify store policy.

## Focused regression evidence

```powershell
pnpm lab check chrome --suite access --expected FULL_CANDIDATE_SHA
pnpm lab check chrome --suite reader --expected FULL_CANDIDATE_SHA
pnpm lab check chrome --suite delivery --expected FULL_CANDIDATE_SHA
pnpm lab check chrome --suite native --expected FULL_CANDIDATE_SHA
pnpm lab check chrome --suite all --expected FULL_CANDIDATE_SHA
```

Each fixed suite runs sequentially and stops on the first failure. The runner writes versioned JSON and Markdown reports under `.output/omni-test/evidence/<sha>/<target>/`, plus a latest JSON pointer. No raw browser URLs, titles, provider credentials, logs or local profile paths are written by the reporter. It reuses only complete PASS evidence for the same source SHA, suite, argument vectors, target, Node, pnpm and platform; use `--rerun yes` for dependency, browser or environment changes or suspected regressions. The browser target is a report grouping, not actual browser execution. The native suite is import-contract testing, not physical media capture. A failed or dirty/changed source cannot generate reusable PASS evidence. Doctor blockers are printed as JSON and exit 2 before executing the suite; they are not cached.

These are synthetic regressions, not live acceptance certificates. The existing real-browser CI and operator-controlled provider gates remain separate.

## Focused real-browser fixture (Chromium)

The existing MangaDex SPA journey can now run independently on a stamped **production** build, without an injected test transport, media encoder or full delivery/export suite. It uses a newly created disposable browser profile, controlled HTML responses and the existing production connector; no real provider account is used. The full CI command remains the default when E2_JOURNEY is absent.

Install the same pinned Playwright version as browser CI in a separate tools directory. Windows PowerShell example:

```powershell
$tools = Join-Path $env:TEMP 'omni-playwright'
npm install --prefix $tools --no-audit --no-fund playwright@1.59.0
& (Join-Path $tools 'node_modules/.bin/playwright.cmd') install chromium
$env:NODE_PATH = Join-Path $tools 'node_modules'
pnpm lab build chrome --expected FULL_CANDIDATE_SHA
pnpm lab browser chrome --suite manga-spa --expected FULL_CANDIDATE_SHA
```

Use bundled Chromium rather than branded Chrome for automated unpacked extension loading, per [Playwright's extension guide](https://playwright.dev/docs/chrome-extensions). This command validates the source/build stamp, blocks on lab lock or detected automation, launches only the reader journey, and saves a source/digest-bound JSON result. Native grants are not covered: the existing disposable-profile grant setup is retained. Real MangaDex access, provider delivery and Firefox acceptance are not implied. If the browser runner cannot launch, inspect its output and install its prerequisites; no existing personal profile is touched. No automatic process killing or lock deletion outside the runner's own lock.

## Read-only site access diagnosis

```powershell
pnpm lab site-probe chrome --origin https://mangadex.org
pnpm lab site-probe chrome --origin https://mangadex.org --tab 42
```

Inspect and run the generated script in the installed extension Options DevTools console. The optional tab ID is chosen by the operator (the existing "Why Didn't This Scrobble?" panel lists IDs). It checks actual host permission, explicit tracking intent, registration and last successful read age separately. Only when all three access checks pass and the selected tab matches the specified origin does it probe the existing isolated-world startup guard, document readiness, visibility and bounded existing triage reason codes. It performs no permission request, tracking mutation, scrobble, provider action or history scan. No title, URL, origin, tab ID, token, raw diagnostic payload or full browsing history is emitted in the JSON. Registration is a snapshot, not proof of running code; the optional guard probe establishes the latter. A missing or stale diagnostic reason is not proof of successful capture. The script does not yet expose precise player/chapter readiness, progress or queue/receipt counts; continue using the existing inspector for those parts of the lifecycle where available.

## Hosted acceptance without a local agent

The Hosted extension acceptance workflow runs against the exact PR head (not the synthetic merge commit) on GitHub-hosted Ubuntu 24.04, Windows Server 2025 and macOS 15. Each job runs the lab selfchecks, clean production Chromium and Firefox builds, manifest lint, a real disposable Chromium reader journey, and installed served-byte verification against the hashed build. The artifact contains build inventories, result JSON and fixture-only reader/Journal screenshots; failure screenshots are captured when a browser page exists. It never uploads personal profiles, provider credentials or history databases. Existing merge-ref CI and the full Chromium/Firefox provider fixture workflows remain independent gates. This matrix is additional coverage, not a replacement for real site/provider, native OS media session or store-signed acceptance. Firefox here is built and manifest-linted, while the existing Linux GeckoDriver suite provides real Firefox interaction.

GitHub runner reference: https://docs.github.com/en/actions/reference/runners/github-hosted-runners
Playwright extension reference: https://playwright.dev/docs/chrome-extensions

### Separate provider fixture builds

The full browser workflow now creates a disposable Git worktree named omni-fixture in runner temporary storage. The exact same previously reviewed loopback substitutions are applied by tests/browser/patch-fixture-transport.py; it refuses a normal or dirty checkout. Both browser harnesses execute inside the fixture worktree. The ordinary production checkout and its build remain untouched, with an always-run clean-source assertion. No fixture extension package is uploaded or released. Both builds continue to use the frozen dependency lock.

### Real Linux player capture in hosted CI

The Ubuntu acceptance job additionally installs mpv, mpv-mpris, playerctl, D-Bus and FFmpeg from Ubuntu packages. A separate D-Bus session contains only the disposable player, which plays a generated tagged audio file. The unchanged native recorder must capture actual MPRIS data before pause, during pause, and after seek/resume; the script verifies bounds, metadata, monotonic timestamps and the minimal schema. The resulting real JSONL is fed into the production Chromium Journal UI; duplicate import is disabled and no events, queue jobs or receipts are created. Fixture evidence is uploaded, not personal media history. This is real Linux IPC and media playback, not a mock playerctl executable; it does not certify all Linux players, desktop suspend/recovery, Windows WinRT or macOS capture.

References: https://specifications.freedesktop.org/mpris/latest/Player_Interface.html and https://packages.ubuntu.com/noble/mpv-mpris.

### Full options and popup surface audit

The hosted matrix runs a dedicated UI journey on the installed production Chromium extension. It covers all eight options sections at 1280 and 360 pixels in light and dark system appearance (32 screen cases), verifies active navigation, keyboard skip-to-main, reload/back navigation, legacy routes, site search, course/lesson creation, Journal creation, preferences persistence, collapsed preferences sections, popup first-run and diagnostics at 320 and 376 pixels, and popup-to-options navigation. It measures horizontal document overflow and runs axe WCAG A/AA checks without blanket exclusions. Every case writes screenshots and machine-readable results; failures collect evidence rather than ending the case loop. Incomplete axe checks are reported, not called passes. The Playwright trace and screenshots contain only disposable fixture data. Automated tests cannot certify subjective polish, every native browser dialog, or all accessibility requirements. The full existing browser workflows continue covering provider actions, toast, import/export and history states. This first matrix is intentionally strict; any actual UI violations must be repaired rather than ignored.

The independent production Firefox UI job uses the existing GeckoDriver temporary-add-on mechanism, verifies every served asset against the production stamp, applies both themes through the actual preferences UI, then captures and audits all eight options sections at desktop and narrower native window sizes (1280 and 600 requested; actual viewport measured) plus popup. It records all 34 results, screenshots, axe violations/incomplete checks and GeckoDriver logs. This is additional to, not a replacement for, the existing real Firefox behavioral suite.

### Populated and destructive-action acceptance

The Chromium UI journey also seeds 61 synthetic local-only occurrences into a disposable IndexedDB fixture (never a real profile). It asserts pagination beyond the 50-row boundary, title/media filtering and empty results, long unbroken titles at narrow width, title correction cancel/save/reload, Library favourites/ratings/private-note persistence and deletion cancellation, populated Stats charts, and History clear cancellation/confirmation/persistence. Every screenshot records the visible control inventory (label, type and disabled state) separately from passing action assertions; inventory is discovery, not a claim that each control has already been exercised. Destructive tests only affect the disposable profile. Existing full provider and backup journeys remain in place.

### Visual regression gate

The separate PR visual regression workflow builds the exact PR base and candidate in independent checkouts, then uses the same pinned Chromium browser, host OS, locale, viewport and theme settings for both. It waits for two consecutive identical screenshot captures and compares 34 screenshots (all eight options screens at two widths and two themes, plus both popup themes). It fails on changed dimensions or more than 0.5% changed pixels (pixelmatch threshold 0.1), saves base/candidate/diff PNGs and a JSON report, and never updates or blesses the base automatically. The budget is an initial explicit policy, not a measured false-positive rate. Deliberate redesigns will require review of their CI diff; no local browser is required for that review. Unstable screenshots are failures with evidence, not silently masked. See https://playwright.dev/docs/test-snapshots for the same-environment rationale.

## CI cost policy: automatic UI and real-browser acceptance

Fast CI continues on ordinary PR updates and master: formatting/lint, type checks, unit tests, both production builds and manifest lint. It cancels superseded fast runs for the same PR. Hosted extension acceptance, the real-browser journeys and PR visual regression now run automatically on every non-draft PR authored by a person, and on every push to master, so no label or local run is needed for UI or end-to-end coverage. Dependabot PRs skip those three heavy suites; their dependency updates keep fast CI and the existing auto-merge contract. The ci:ui and ci:full labels remain available to re-run the opt-in Trakt probe, release audit and adapter canary, or to rerun the UI suites on a snapshot without a new commit. A label added later still triggers a fresh UI run. Once on the default branch, the Actions tab also permits manual dispatch; visual regression requires a reviewed full baseline SHA. The candidate and baseline identities remain explicit in artifacts. Heavy suites are not substitutes for required fast CI or tagged-release certification. Tagged release certification remains unconditional. Existing required-check configuration was inaccessible (HTTP 403); no protection was removed or modified. Never interpret a skipped job as a tested result. Do not treat a skipped or stale UI workflow as evidence of passing acceptance. No scheduled UI runs are introduced.

### Major-change checklist

Use ci:full once a batch is ready (not for every small commit). This runs hosted UI/accessibility, PR visual regression, real Chromium/Firefox fixtures, Trakt account interactions, and the release reproducibility audit in addition to normal CI. The three UI/E2E suites already run on every human non-draft PR push; a full batch additionally runs the Trakt probe, release audit and adapter canary. Use ci:ui for the two UI workflows only. Do not use both labels simultaneously; remove and reapply the chosen label when a new candidate needs certification. Ordinary commits keep the fast checks. Release tags retain the separate existing certification workflow. A full run is not proof of all conceivable input combinations or live-provider behavior.

The full Chromium UI suite additionally verifies rejected invalid site origins without changing tracking intent, an empty site search, invalid regex rejection without persistence, malformed native file rejection, invalidating a previously valid import preview, successful recovery, duplicate native import, cancel/confirm native-data deletion, and a corrupt backup rejection with retained history. These assertions execute against actual installed extension controls. Coverage still distinguishes fixture inputs from live services, and no exhaustive guarantee is made.

The popup journeys exercise the popup against a local fixture tab. Playwright cannot see the browser-native action popup window as a page, so the popup document is opened in a tab and only the active-tab lookup answers with the real fixture tab identity; every other popup call is the installed extension's own code against real browser APIs. One journey clicks "Track site" on an ungranted origin and verifies the popup's handoff to the options grant banner with the exact `?grant=` pattern. The other seeds a local pending session and occurrence in the disposable ledger, then verifies the popup's title-correction cancel, block-title confirmation with persisted settings, and capture cancellation with the stored cancelled occurrence. The native action-popup window and the per-origin permission prompt itself remain manual gates; both journeys run on Chromium in hosted acceptance. The active-tab identity seam is test-only and no production source changed.

### First hosted results and corrective changes

The first visual regression run (48419818556, prior candidate 3cb432ef) passed the 34-pair comparison. Windows UI evidence (48419818521, job 148720750308) independently found insufficient light warning contrast (4.3:1) and a dark hovered primary button with 1.01:1 contrast. Dark primary hover was inheriting the generic hover background while retaining dark accent text. The shared theme now preserves the accent background on primary hover and darkens light warning text. Existing axe gates remain strict. Learning lesson selectors now match the numbered heading; history edit controls target the specific row rather than all 50 buttons while filters settle. Independent corruption/deletion cases use an unchanged fixture row to avoid cascading failures. Firefox now uses the same GeckoDriver system-access flag as the established working E2 harness. These changes require a fresh full run; the earlier pass does not certify the new CSS.

A dedicated primary-button hover regression in both color schemes computes the foreground/background contrast ratio from actual browser styles and independently runs axe; the underlying token fix is not exempted from visual comparison.

### Firefox privileged navigation compatibility

Firefox 153 and later intentionally restrict privileged navigation from the content WebDriver context ([Mozilla bug 2048451](https://bugzilla.mozilla.org/show_bug.cgi?id=2048451)). The dedicated production UI harness uses GeckoDriver system access only in its disposable browser profile to open the installed extension page in browser chrome context, then returns to content context before inspecting the page. It waits for the exact destination and completed document, closes the prior test tab, and checks that tabs do not accumulate. The runtime served-byte check and all 34 screen assertions remain mandatory. This is not a native permission prompt test, and no production security setting or extension source is changed. Hosted browser execution is required to certify this change.

The labeled baseline at ae13bd78 failed on Firefox 161 while waiting for the first History heading (job 148732211618; artifact 16342179123). The downloaded artifact contained an empty results array, a build stamp and GeckoDriver logs but no startup screenshot. The revised harness resolves the installed add-on URL using Firefox's WebExtensionPolicy instead of assuming a profile UUID, checks the actual runtime add-on ID, records browser versions and emits a startup failure record, document diagnostics and screenshot when available. The observed timeout does not prove that UUID or browser context caused the failure; those are harness hardening changes pending hosted validation. See https://bugzilla.mozilla.org/show_bug.cgi?id=1959376 for the browser-side URL lookup.

### Hosted failure follow-up and control interaction coverage

Baseline ae13bd78: Windows and Linux Chromium UI artifacts each record 51/51 passing cases. Linux native MPRIS failed before recording; mpv.log was empty and there was no recorder output. The upstream [mpv-mpris fixture](https://github.com/hoyon/mpv-mpris/blob/master/test/setup) explicitly disables automatic script loading before loading its plugin, waits for IPC and player registration, and preserves player logs. The hosted fixture now follows that approach with a disposable Xvfb/D-Bus session, explicit single plugin, startup process/IPC checks, and failure diagnostics. The cause of the original startup timeout is not confirmed. Pause/seek/resume and real Journal import assertions are unchanged.

Control inventories previously included descendants of closed disclosure panels. The Chromium inventory now excludes them (including nested disclosures), separately from action assertions. New installed-extension cases exercise Unicode learning titles, disabled reorder boundaries, explicit completion, live cross-tab propagation, reload, cancel/confirm lesson removal, and keyboard disclosure toggles with focus retention. These cases are not certified until the candidate hosted run passes. See [Chrome extension E2E testing](https://developer.chrome.com/docs/extensions/how-to/test/end-to-end-testing) and [Playwright extension testing](https://playwright.dev/docs/chrome-extensions). Native permission dialogs and physical OS media remain distinct gates.

### Second full-run failure diagnosis and recovery

At f9b3d654, the Linux Chromium artifact (16345910992) records 53/53 UI cases passing; Windows hosted acceptance also passed. Firefox artifact 16345048296 contains the actual rendered History screen, the correct installed extension URL and DOM heading History. Selenium's rendered text includes CSS capitalization (HISTORY), so the case-sensitive comparison was a harness defect. The selector now verifies visible semantic DOM text. The Linux native fixture failed before launching mpv; the package manifest may list both a symlink and its target ([Debian package file list](https://packages.debian.org/bookworm/amd64/mpv-mpris/filelist)). The fixture now logs package paths and requires one unique resolved readable plugin. All real media observations and Journal assertions remain mandatory.

Assumption inversion: a previously successful save can be followed by an invalid edit, and success and error messages must not coexist. The thresholds editor now clears old success before validation and reports storage rejection instead of an unhandled promise. The installed-extension thresholds-save-reject-recover case verifies a valid save, rejected invalid input, absence of stale success, unchanged persisted settings, reload, correction, and two audited screenshots. Cleanup-rule saving likewise clears its previous success before validating a new draft. These changes need new hosted certification; they are not a claim of full UI interaction coverage.

### Learning course isolation

The selected course and form values were mutable while a storage lock was being acquired. All learning mutations now capture the course ID when the action begins, and form submissions capture their input strings before awaiting storage. Switching courses invalidates pending playlist reads and clears course-specific drafts; the course panel is keyed so its file input and disclosure state are also reset. Manually editing a links draft invalidates any outstanding CSV preview. The UI regression submits a mixed valid/invalid batch (atomic rejection), then duplicate video aliases (one lesson), switches courses, checks that drafts do not leak, and returns to verify the first course retains its lessons. A new hosted run is required to certify this test.

### Blocklist write rejection and recovery

The blocklist editor previously left its last success message visible when a later write rejected, and could submit empty defaults before the initial read completed. It now gates editing on a successful initial load, disables duplicate submissions during persistence, clears old success, retains the rejected draft, and announces failure. Reload is required after an initial read failure.

The installed-extension case `blocklist-save-failure-recovery` rejects the settings Web Lock in the isolated browser page, verifies unchanged stored settings and retained input, restores the native method, and verifies successful retry and reload. This is injected lock failure, not real quota exhaustion. The storage wrapper regression separately injects a quota rejection before mutation and verifies that a queued write observes the committed value and can recover. Neither test requires a production fault-injection API. Chromium hosted execution and the pinned repository checks are required before claiming certification.

Storage failure contract: https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/storage/StorageArea/set

### Cleanup-rule lifecycle and concurrent edits

The rule editor previously allowed overlapping mutations and read the live draft name after persistence. Toggle saved a complete stale rule object, which could overwrite a second editor's changes or recreate a deleted rule. Adding rule 101 also succeeded despite the reader accepting only 100. The updated editor disables mutations during initial load and writes, retains the draft on rejection, refreshes the committed list, and reports uncertain failures without claiming success. The toggle updates only the current stored enabled field and refuses a deleted name. The existing 100-rule reader limit is now enforced on new writes.

The unit regressions exercise stale toggles, concurrent edits and the rule limit. The installed Chromium journey `cleanup-rule-lifecycle` exercises creation, replacement by name, reorder boundaries, enabled state, reload persistence and deletion, inspecting the actual committed settings. The cache clear remains a separate write; a failure after the settings commit may leave a changed rule and stale resolution cache. Full hosted certification is required. Native Web Locks contract: https://developer.mozilla.org/en-US/docs/Web/API/Web_Locks_API

### P0 account authorization and portable identity

The SDK read and direct mutation paths previously reauthorized an account but reused the headers captured before authorization. They now use the current account headers at the I/O boundary. The conformance regression rotates the header and verifies the actual two fetch calls. Account disconnect and consent changes now share the existing exclusive UI busy state, report errors without exposing exception payloads, and retain that state until refresh completes. Inline provider forms remain separate and are not certified by this change.

Portable backups now retain only validated Webtoons title and episode IDs on reviewed viewer hosts; all unrelated query values are stripped. Round-trip and invalid-identity regressions cover the history-only import path. The multipart exporter uses the same portable occurrence sanitizer. Actual browser and multipart acceptance remain required.

### P1 matching and numbering interactions

Saved matches no longer expose stale actions after a failed refresh, permit duplicate mutations, or retain a hidden forget confirmation. Episode numbering disables the entire form while loading/saving, prevents writes after an initial read failure, and clears stale feedback on removal. Installed Chromium journeys cover forget/cancel/hide/reopen/reset and conflicting episode ranges, reload and removal. These are synthetic local fixtures, not live-provider certification.

### P1 preference initialization and AI credential isolation

Appearance, digest and AI settings now fail closed on initial read failure, guard concurrent saves and distinguish errors from successful status messages. AI validates endpoint and model before requesting permission, catches permission rejection, and clears the draft API key on endpoint edits to avoid accidentally reusing a credential for another endpoint. The installed Chromium journey uses a synthetic key with the feature off, checks clearing, invalid public HTTP rejection and reload recovery; it does not contact a provider. Existing endpoint validation is a literal address policy, not a DNS sandbox.

### P1 popup mutation coordination

The popup now serializes capture mutations and site changes against manual sync, disables corresponding controls while pending, reports rejected operations, and refreshes the registered site state after a partially failed toggle. It no longer closes after a failed permission handoff tab creation. Pending delivery controls remain visible even when the history page is empty. SSR regressions verify the first-run gate and disabled controls; actual active-tab interaction coverage is still required. This does not certify cross-context atomicity or the separate confirmation component.

### P1 custom site and permission lifecycle

The Sites address field previews the exact normalized browser permission before a request. Pasting an HTTPS link narrows the scheme, but not its path, query, or port. The installed Firefox journey checks the 320 px layout, linked invalid-input feedback, and native Deny/Allow for the same previewed host without visiting it.

A rejected permission lookup must not be treated as revocation: reconciliation now propagates the failure without removing tracking intent, while the capture gate still fails closed. A simulated browser-API rejection regression verifies both behaviors and successful recovery. Sites now ignore stale refresh completions, disable mutations when access cannot be verified, keep the busy guard through refresh, and restore the checkbox to committed state before asynchronous permission prompts. The custom connector wizard requires a successful initial load and rechecks tracking permission before persisting a previously previewed rule. Native permission prompts and cross-context races remain separate acceptance gates.

### P1 encrypted synchronization recovery

A transport now consumes its conditional write authorization before dispatch, so a second write after success, timeout or HTTP conflict requires a fresh pull. The existing initial conditional-create path remains supported. Local projection failure after a confirmed remote write now has an explicit phase; the next manual synchronization can recover missing records without importing receipts or delivery intent. UI endpoint or storage changes clear authorization, signing keys and create-object intent; post-success audit refresh failure is reported separately from transfer failure. Five additional deterministic test cases cover these paths. Real WebDAV/S3/Gist service compatibility and installed-browser interaction certification remain outstanding.

### P1 accessibility: reflow, RTL and forced colors

Added eight installed-Chromium 320-CSS-pixel reflow journeys, a forced-colors native checkbox check and a narrow RTL keyboard-focus journey, each with screenshot and axe evidence. Shared form controls can shrink, narrow split layouts wrap, and the Sites UI uses logical positioning and native checkbox rendering in forced colors. References: [WCAG 2.2 reflow](https://www.w3.org/WAI/WCAG22/Understanding/reflow) and [MDN forced colors](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/At-rules/%40media/forced-colors). A 320 CSS pixel viewport is the reflow equivalent of 400% zoom at 1280 pixels; it is not a native browser zoom test, full RTL localization or actual Windows high-contrast certification. Firefox and populated-state parity remain open.

### P1 static UI change-review gate

Standard CI checks `tests/browser/ui-control-inventory.json` against every Svelte component's exact Git blob identity. A new component, added or removed control, or any same-count source edit requires explicit inventory review; listed Chromium journey names must still exist. All entries deliberately remain partial. Component-level links do not imply every control was exercised. This conservative gate also catches noninteractive source edits and can require updating the reviewed hash after formatting. It does not parse dynamic controls, assert action outcomes, cover content-script-generated markup or prevent an incorrect manual inventory update. New controls must be reviewed with behavioral evidence before certification. Run `node --test scripts/ui-control-gate.test.mjs` and `node scripts/ui-control-gate.mjs` locally. The test lab does not auto-refresh the manifest.

### P0 multipart restore interruption boundaries

Restores now recheck cancellation after manifest verification, lease renewal, blob reading and hashing. Two deterministic IndexedDB fault-injection regressions interrupt a later part after the first part has been staged, and interrupt the final atomic transaction after the first event insert succeeds. Both assert no visible partial history, no delivery jobs or receipts, removal of staged rows, and successful manual retry. These are synthetic transaction-boundary tests, not a physical browser-process-kill certification.

### P0 automatic resolver-cache generation fence

Cleanup rule edits now commit a random cache revision in the same settings write as the rule chain. The resolver reads both from one settings snapshot, and automatic cache entries carry the revision of the search that produced them. Unversioned or mismatched entries are rejected lazily; a completed search from an older revision cannot deliberately seed the current cache. This removes the separate fallible cache deletion from the rule editor. Explicit aliases, not-media decisions and identity graph pins are not cleared. The reusable graph still resolves the current cleaned lookup against known candidate identities. An already-running provider resolution may finish for its original capture; this change fences reuse, not cancellation of every in-flight provider operation. Regression fixtures cover edits, old-generation writes, TTL and LRU behavior.

### P0 SDK delivery ambiguity and rate-limit boundaries

Direct SDK mutations now count toward the same multi-request fence as adapter-controlled requests. Once a mutation is acknowledged or multiple mutation requests have been attempted, later failures are uncertain instead of retryable or definitively rejected. HTTP 408 after dispatch is uncertain; an explicit 403 authentication failure is not a transient retry. A single direct 429 can retry after the existing rate-limit callback completes, but a rejected backoff persistence operation remains uncertain. Eight synthetic conformance cases cover these transitions. No live provider writes are performed, and physical worker-kill recovery remains a separate acceptance gate.

### P0 worker interruption and settlement recovery

Existing E2-04 already terminates the actual Chromium MV3 worker after a held provider POST. E2-04b adds a distinct real termination after successful receipt settlement, checking that accepted receipts and request counts remain unchanged. A deterministic SDK/IndexedDB test aborts the receipt transaction after an accepted response, reopens the ledger connection, runs forced recovery, verifies the uncertain outcome and rejects a late stale claim settlement. A second test covers an unrecoverable orphan: the drain stops before network I/O rather than looping indefinitely, and a later healthy drain can recover it. Firefox process termination and physical OS process-kill certification remain separate gates.

### Windows native site consent

The Windows native-consent lane uses the runner's machine-installed, Authenticode-valid Google Chrome in a headful, disposable profile. It loads the exact built extension through Chrome's documented **Extensions → Developer mode → Load unpacked** UI and an owned Windows folder picker. It requires the same signed Chrome process and the expected checkout build directory, and verifies the installed extension's served bytes. The Windows Common Item Dialog is validated at the Win32 handle level: the exact foreground dialog, root-owner process, Shell filename editor and standard Select Folder button must all agree. The harness writes only to the verified edit control, uses a bounded native message to read the full path back, confirms once on the verified child button, and checks that the picker closes. It does not send global keyboard input. The later optional-host permission dialog must still pass the separate Chromium UI Automation checks. It does not re-enable the removed command-line loading flag, edit Preferences, or use experimental extension-loading protocols. Other automated browser lanes still use the pinned Chrome for Testing runtime. It clicks the actual **Add site** form for the loopback fixture and handles Chromium's native **Deny** and **Allow** controls through Windows UI Automation. Each action requires the exact signed browser executable, interactive session, owning temporary profile, foreground window, extension prompt and loopback warning; page-owned buttons and ambiguous prompts fail closed. Chrome may provide the prompt name on both the native dialog and its visible heading. The matcher accepts those as one dialog only when the heading, loopback warning and both choices belong to the same native UI Automation window. Distinct windows with identical names, duplicate choices, document-tree elements and split dialogs still fail closed. The full dialog and its controls must have the same runtime identities immediately before invocation. This lane keeps the Chromium sandbox enabled and does not edit Chromium Preferences or Secure Preferences. PowerShell 7 verifies Authenticode before launch; Windows PowerShell Desktop (STA) loads the managed UI Automation client and checks the same binary digest before any native action. The temporary profile must be a direct, non-linked child of the hosted runner temp directory. Failure reports expose only the runner phase and bounded prompt and picker role counts, never paths, process arguments, or UI text.

On Windows, the signed-popup journey runs as a separate required step and Node process, after
the general Playwright Chromium screen suite has torn down its browser and profile. A general
browser failure does not suppress the independent native result, and the native result cannot
turn the general failure green. The signed profile and its receipt live in their own evidence
directory. Linux/macOS fixture-setup consent is still exercised in the general UI suite.

The permission prompt itself is native. Other popup assertions use the installed popup document in a browser tab with the disposable active-tab identity supplied by the harness, not the native toolbar surface. The test records grant, intent and script-registration state before consent, after Deny, after Allow, and after revocation. The extension cannot read an ungranted tab's URL: the driver independently attests the exact loopback document, keeps the tab and window identity pinned, and rejects navigation. The Windows receipt must show URL hidden before consent and after Deny, visible after Allow, and hidden again after revocation. It checks the popup's review/cancel behavior and zero queued work or receipts. Only a successful end-to-end journey writes `windows-native-consent.json` with the exact tested commit and installed-member digest. The headless profile setup used by other fixture lanes is not native consent evidence. PowerShell's `-SelfTest` checks match boundaries without opening a browser; only the hosted Windows execution can certify the actual permission dialog.

References: [Load an unpacked extension](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world), [Chrome's command-line flag removal](https://developer.chrome.com/blog/extension-news-june-2025#removing_the_--load-extension_flag), [Chrome permissions requests](https://developer.chrome.com/docs/extensions/reference/api/permissions), [Chromium native extension prompt](https://chromium.googlesource.com/chromium/src/+/main/extensions/browser/install_prompt_data.cc), and [Windows Invoke pattern](https://learn.microsoft.com/en-us/dotnet/api/system.windows.automation.invokepattern.invoke).

### P1 Windows GSMTC hosted gate

Added an OS-native WinRT SMTC publisher fixture, production GSMTC recorder execution, strict JSONL verification and installed Chromium import using the recorded file. The Windows hosted acceptance job now fails if the runner does not provide an eligible media session or if play/pause/seek evidence is missing. This uses synthetic metadata through actual OS APIs, not a real audio playback or reconnect certification. Native logs, source ID, JSONL and screenshot are uploaded with existing hosted evidence. No Windows execution is claimed until the hosted gate completes.

### P1 native platform extension

Added the opt-in macOS Music-only recorder and strict import source contract, with hosted JXA compilation and Python observation tests. Extended the Windows native fixture to verify a real GSMTC disappearance and same-app recovery. Real macOS Automation approval/playback and physical Windows player reconnect are not claimed by these fixtures.

### P1 behavioral expansion and Firefox parity

Added Chromium journeys for site policy validation and persistence, custom wizard preview gating, chapter watch lifecycle, digest off persistence, PDF bookmark validation/edit/delete, Playnite snapshot replacement, music import deduplication, retention preview invalidation and webhook form validation/cancel. Ten previously unmapped components now reference an actual acceptance journey, but remain partial. Firefox now exercises navigation, site search, PDF bookmark editing and native Music-format import/deduplication in addition to the existing 34 screen audits. No browser permission approval or real provider credentials are simulated as certification. Remaining conditional account forms and populated-state controls are not fully exercised.

Added five more no-network Chromium journeys for encrypted credential clearing, unauthorized manual/automatic/background music delivery guards, playlist secret clearing, invalid journal and game-session imports, and viewing activity import/cancel/clear. The inventory now links 34 of 52 components to explicit Chromium acceptance journeys; the remaining 18 are not certified. These are executable tests, not successful-run evidence. The Firefox search locator now follows the actual associated label rather than assuming an aria-label on the checkbox.

### Full matrix failure corrections

Run 48446060591 found three Chromium UI failures on all platforms: forced-colors active-link contrast, imported-music repeat count, and a wrapping-label selector in encrypted sync. The active navigation link now uses system foreground/background colors; repeat counts include rows already stored, and the test waits for the loaded list before reimport. The sync test targets the unique storage selector. Both full browser suites recognize the new alert role for rejected encrypted transfers; Firefox also waits for the enabled custom-site input. Windows retains the recorder process handle before exit and prints diagnostics on failure. Visual run 48446060670 found four differences at 360px; the added narrow wrap rules now apply at 340px and below, preserving the 320px reflow test and the unchanged visual threshold. These changes require fresh CI verification; no visual exclusions or failure suppression are added.

## Combined production certification (2026-12-10)

PR #53 at `85d8f64c48798afc44b417dfd3332b6f6ec14232` passed all six workflows: [standard CI](https://github.com/smresponsibilities/omniscrobbler/actions/runs/48449554041) (2,202 tests in 146 files), [hosted acceptance](https://github.com/smresponsibilities/omniscrobbler/actions/runs/48450346925), [real-browser journeys](https://github.com/smresponsibilities/omniscrobbler/actions/runs/48450347062), [visual regression](https://github.com/smresponsibilities/omniscrobbler/actions/runs/48450346829), [Trakt probe](https://github.com/smresponsibilities/omniscrobbler/actions/runs/48450346826) and [release audit](https://github.com/smresponsibilities/omniscrobbler/actions/runs/48450347010). The Windows real GSMTC fixture and reconnect, Linux MPRIS, macOS recorder contract and installed Firefox jobs passed. PR #55 independently passed four workflows at `559383968352c035e449982e2a5bf5ffe6ed6c53`. These are branch-specific results, not a certification of the combined tree.

PRs #53 and #55 were merged into `fix/e4-live-reader-capture` after the head selected by PR #44. The resulting combined commit `6166db5b3115b565921fec007d580b8b88ca164a` was absent from `master` (`cf01bf02b6f9abbe7ad067aca617ebf853b0c57e`). The integration candidate retains both ancestries and the master-only release workflow. Component hashes are reconciled against the actual merged tree; 34 of 52 components have direct journey mappings, not exhaustive control coverage. All five expensive verification workflows now also run on pushes to master. Visual regression uses the push's exact previous commit as baseline; no threshold changes. Store publication remains tag-triggered and separate. Run all six workflows on the combined PR and again on master after merge.

### Combined macOS snapshot failure (2026-12-10)

Hosted acceptance run 48529589523 passed Windows, Linux and Firefox; macOS failed the Playnite replacement journey. The same text appears in the preview and committed list, so waiting for that text alone did not prove persistence before reloading. The journey now waits for successful commit and preview removal, reads the exact browser-stored snapshot, then reloads. It exercises cancellation, injected storage-lock rejection, recovery and ten additional replacement/reload cycles, including equal and zero counters. The import UI clears the file selection so the same file can be chosen again, prevents concurrent commits/clears, and clears stale success/error notices at action start. Unit tests exercise 100 snapshot replacements and rejection/recovery. New execution evidence is required; no assertion retry or timeout increase is used.

A separate local dry run on the exact `playnite-import.ts` Git blob `31d45745ad5d3844b9d756259caaa022f762d756`, compiled with TypeScript and isolated mock storage, passed 1,000 seeded replacements, 143 rejected writes, 91 invalid snapshots, and 77 clears. The harness checked every committed state and change-count calculation against an independent map-based oracle. It does not certify Svelte rendering, real extension storage or the installed macOS browser; those remain covered by hosted acceptance. The standard CI formatter reported one import wrapping change, applied exactly and verified against its expected blob prefix.
