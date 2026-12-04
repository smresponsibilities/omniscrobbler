# CS-097b / E2 — real-browser release verification

Status: draft verification handoff; implementation and certification not started.
Base: `1b27d6638dc5ac69e494e976041670c4dd8770a6` (merged CS-098 / E1, PR #28).
Preserve the 1,119-test baseline and all CS-094–098 safety invariants. No live provider write, no release or store submission, no production credential, no automatic merge.

## Required deterministic Chromium journeys

Use the actual built Chrome MV3 extension in a persistent profile, pinned Playwright 1.59.0 (verified E1 lifecycle harness), and a local deterministic video/reader site served on loopback. Block external traffic; use a fixture transport at the provider network boundary, not a fabricated heartbeat response or synthetic ledger row as application evidence. Record browser version, build SHA, fixture origin, extension ID, assertion logs and sanitized failure diagnostics. Use isolated profiles per journey; do not weaken permissions or production manifests for a passing test.

### E2-01: actual content script, worker response, page toast and Cancel

1. Grant the fixture origin through the real extension site-toggle path and confirm the browser permission and registered content script. Load the fixture page normally.
2. Generate sufficient observed active consumption under the real tracker rules (not a static loaded page or a single seek). Verify the real content heartbeat, capture/checkpoint commit, resolver and queued occurrence.
3. Inspect the real on-page shadow-root toast: Scrobbling with the correct title and visible Cancel. Assert the returned occurrence ID corresponds to the persisted event and queue job. Never inject a fake heartbeat return or call the Cancel handler directly.
4. Click the real Cancel button before the undo window expires. Assert the exact ledger occurrence becomes cancelled, jobs disappear, no provider mutation was dispatched, and a later sync/restart cannot replay it. Assert a different occurrence is not cancelled. Track and assert post-undo-window behavior independently.
5. Test SPA navigation while a response is pending; no stale prior-route toast or duplicate observer/timer delivery.

Production seams: src/entrypoints/scrobbler.content.ts, src/entrypoints/background.ts (heartbeat, cancel-scrobble), src/core/messages.ts, src/core/page-toast.ts, src/core/tracker.ts, src/core/ledger/ledger.ts.

### E2-02: actual grants, registration and live revocation

1. Start on an ungranted fixture origin; verify no content-script tracking. Drive real grant and registration; assert permissions.contains and registered scripts, and existing-tab behavior.
2. Toggle off through the application, assert unregister and host-permission removal. Test both existing and new tabs. Assert active session cleanup and no new accepted capture or delivery from that origin. Already-injected scripts may still run; the worker must deny unauthorized heartbeats, not rely only on future injection prevention.
3. Independently revoke the grant using the actual browser permissions API, without the application toggle. Verify permissions.onRemoved reconciliation, registry state and session cleanup. Re-grant and prove exactly one registration and no duplicate delivery. Include unrelated origin, popup reopen and service-worker restart checks.
4. Do not mock the permissions API to certify the real permission journey. If native prompt automation is unavailable, preserve a clearly identified manual release gate and record separately the automated post-grant lifecycle.

Production seams: src/core/site-toggle.ts, src/core/site-registration.ts, src/core/site-pattern.ts, src/entrypoints/background.ts (permissions.onRemoved).

### E2-03: capture → resolve → authoritative ledger → live UI → restart

1. Use fixture media and a mocked transport with deterministic matching and successful delivery. Configure test-only fake registration/consent through the extension. Block all actual provider traffic.
2. Open separate Popup, History and Accounts contexts before capture. Drive the real page and verify occurrence + checkpoint persistence before resolution, resolution outside IDB transactions, frozen destinations and committed claim before the mock mutation.
3. Assert exact stable event ID, backend job and receipt records; timestamps and status agree across all views. Verify updates arrive from post-commit revision hints without refresh polling or reopen. Test both accepted receipt and independent uncertain-write scenario; uncertain must not auto-replay.
4. Stop the actual MV3 worker through the verified CDP mechanism. Assert previous worker-global nonce is gone (not merely a new Playwright Worker object); restart through real runtime messaging. Assert persisted state, no duplicate job/mutation and live UI consistency. Check storage.local legacy ledger keys remain absent.
5. Independently test full profile restart and reconnect. Raw IDB reads are assertions only, not a substitute for application capture/write.

## Verification tiers and boundaries

- E1 already verified 11/11 native Chromium ledger scenarios, 1,119 unit assertions and native loopback quota; those tests are not proof of the three live-page journeys above. See CS-098_LEDGER_CONTRACT.md.
- First draft must preserve original baseline; collect exact failing behavioral assertions before any production repair. Separate harness/infrastructure failures from product failures and do not make a positive test pass with mocks that replace the behavior under test.
- Chromium is not Firefox certification. E2 also retains independent real Firefox extension verification through supported web-ext/geckodriver/BiDi tooling, AMO source-package review, representative live-site compatibility and permission-policy checks. No claim of authenticated provider acceptance or store approval.
- E4 remains responsible for >25,000-record streaming archives and unbounded statistics. E2 must not reopen that architectural scope.

## Closeout

Record exact head SHA, workflow and job URLs, browser versions, independent journey results and remaining human/live-provider gates. Keep permanent CI and Trakt regression green; do not remove useful permanent browser coverage simply to obtain green CI. Merge requires explicit verified completion of the agreed E2 scope.

## First harness implementation

- `tests/browser/e2-fixture.cjs` serves a real 24-second generated VP9 WebM (range requests supported) plus deterministic local Trakt-shaped resolver and delivery responses. No live credentials. Actual playback with real wall-clock observation, no fake MediaState or injected ledger rows. Chromium has a 40-second existing undo-window setting; Cancel must precede dispatch and zero mutations must remain after sync and restart. A delayed response after dispatch would be insufficient.
- Chromium builds the unmodified extension first, then an isolated build that redirects exactly the Trakt base endpoint to loopback. No manifest or production source change is committed. External DNS/HTTP requests are blocked in the disposable profile. Optional host grant is provisioned in the closed disposable Chromium profile, then verified via real permissions.contains; the application's Add site path, registration, actual permissions.remove and background reconciliation are tested. This is not native permission dialog automation. Profile provisioning is a setup gate and may require adjustment for browser preference integrity enforcement.
- Firefox uses Selenium 4.41.0 and actual GeckoDriver temporary add-on installation, not Playwright Firefox flags. The fixed profile UUID is fixture-only. It checks native IDB initialization, actual background messaging, native permission presence, real local capture and History reload. Privileged browser permission setup is a fixture seam; no native prompt automation or authenticated Firefox delivery claim. Verify actual runner Firefox/GeckoDriver version from logs. References: https://www.selenium.dev/documentation/webdriver/browsers/firefox/ and https://searchfox.org/firefox-main/source/toolkit/components/extensions/ExtensionPermissions.sys.mjs.
- First CI attempts are harness candidates, not certified behavioral reds. Distinguish setup, locator, media timing and platform failures from product failures. Full uncertain delivery, separate UI toggle-off/re-grant, SPA late response and independent Firefox provider-consent journeys are outstanding. No production fixes in the first harness commit.

## First-run triage — d1b250d6 (2026-12-04)

[Browser run](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47334232783) failed before either browser journey executed: both runners lacked the system ffmpeg encoder (exit 127). Chromium production and isolated endpoint builds, Playwright 1.59.0 installation, Firefox production build, manifest lint and Selenium 4.41.0 installation succeeded. Runner Firefox reported 161.0; Playwright installed Chromium 147.0.7727.15. No grant, extension navigation, playback, toast, cancellation, revocation or restart assertions ran. [Permanent CI](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47334232665) stopped at Prettier differences in both CommonJS harness files; baseline unit tests were not rerun on this head. These are infrastructure/style failures, not behavioral reds. Follow-up adds explicit system ffmpeg installation and a temporary exact formatter-diff diagnostic (restores original files before browser execution). No production changes or weakened behavioral assertions. Native permission dialogs remain manual; SPA late response and uncertain recovery follow the first verified journeys.

## Second-run triage — 4efc21d4

[Exact browser workflow](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47334573407): both FFmpeg 6.1.1 installations and VP9 encoding steps passed. Firefox 161.0 passed 2/2 independent real-browser journeys (temporary add-on install, boot, background messaging, native ledger, real local media capture/checkpoint and History reload). Chromium 147.0.7727.15 passed native permission provisioning, application registration and view setup; its first Scrobbling-toast locator timed out after clicking Play. The original log does not show media progress, ledger rows or resolver traffic at failure, so it does not distinguish harness timing/transport from a product defect. No production repair is authorized on that evidence alone. [Permanent CI](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47334573456) stopped at formatting. Commit `870b690a8955e0868be605989adfd948d70bccf9` applies the exact formatter diff from the completed Chromium log to the two harness files only. The next diagnostic commit preserves the original toast assertion and records actual playback start, page state, fixture ledger snapshot, registration, settings and sanitized local fixture requests on failure. All scenarios use synthetic local fixtures; no live credentials. Native permission dialog remains manual.

## Confirmed E2 behavioral red — 5baedf81

[Chromium job](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47335546195/job/145049845290) reached real playback, completed 24 seconds, observed 19.614768 seconds of active playback, resolved Trakt fixture ID 7001, committed the queued occurrence and pending job with the 40-second undo window, and made no mutation request. Native permission and dynamic registration were valid. The shadow toast remained Tracking and the original Scrobbling assertion timed out. [Firefox job](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47335546195/job/145049844626) passed 2/2 again. Permanent CI failed only the diagnostic formatting difference, applied exactly in the fix candidate.

The background listener returned a Promise as a native asynchronous reply. Chromium 147 precedes the documented native Promise reply support (Chrome 148): https://developer.chrome.com/docs/extensions/develop/concepts/messaging and https://developer.chrome.com/docs/extensions/develop/concepts/browser-namespace. Candidate correction keeps all existing trusted-message gates, routes the result through sendResponse, returns literal true only for handled async messages, and settles failures once without exposing sensitive errors. Added three native callback-contract tests; original real page toast assertion is unchanged. This diagnosis is supported by the observed persisted event and browser documentation, but causality and the fix require exact-head real-browser green. No merge or E2 completion claimed.

## E2 progression — ee087f02

[Permanent CI](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47336331736) and [Trakt regression](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47336332078) passed. [Chromium](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47336331896/job/145052535972) passed the original real toast/Cancel assertion: queued occurrence cancelled before claim, History and Popup reflected cancellation, and zero mutation requests. The next movie resolved to fixture ID 7002 and was queued, but explicit sync-now from the Options tab produced no mutation and no receipt before the 25-second deadline. The current trustedUi implementation categorically rejects sender.tab; that excludes actual top-level extension Options tabs. Candidate admits only browser-supplied same-extension allowlisted UI documents, rejects non-top-level frames and mismatched tab URLs, and tests both acceptance and denial. Explicit force drain also waits for an existing drain lock rather than silently dropping the command; background alarm/heartbeat drains remain nonblocking. Original cancellation and delivery assertions are unchanged. [Firefox](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47336331896/job/145052535475) failed the immediate migration marker assertion before playback. Empty history renders before asynchronous initialization; the fixture now waits for the real database and committed marker without creating the DB itself. This is a readiness-harness correction, not a migration behavior change. Exact-head browser verification remains mandatory.
