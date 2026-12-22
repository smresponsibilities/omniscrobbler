# Production acceptance and owner handoff

Baseline: PR #60 merged as `cb24a6b44d06958432bb10bc01d744e06d0b7927`. Its eight PR workflows passed, including 2,470 standard tests. The new master matrix must certify its own exact SHA. No provider dispatch run was observed when preparing this handoff. All four OAuth registrations remain placeholders in app.config.ts.

## Outstanding acceptance inventory

| Package | Remaining engineering and evidence | Owner dependency |
| --- | --- | --- |
| CI-01 | Safely reconcile merged branches and redundant PR #59 | Review squash-merged branch deletion; do not bypass ancestry guard |
| CI-02 | Exact master certification, critical standard and browser step checks | Merge reviewed changes and verify final commit evidence |
| CI-03 | Live AniList read, expiry, negative token and installed extension auth | Dedicated account and registered client |
| CI-04 | Trakt real browser PKCE, token refresh and production callback approval | App registration, approved HTTPS redirect, consent |
| CI-05 | Actual provider delivery, receipt, deduplication, reconnect and cleanup | Dedicated accounts and explicit per-provider write approval |
| CI-06 | Remaining individual control states, keyboard and persistence coverage | Review screenshot evidence and uncovered paths |
| CI-07 | Firefox Android and native permission grant/deny/revoke | Android phone or emulator and signed test build |
| CI-08 | Live media observation and history across catalog sites | Lawful access to login/region/subscription-restricted sites |
| CI-09 | Physical native playback, application exit and consent | Windows, Linux, macOS Music and supported mobile devices |
| CI-10 | Store submission contracts, policy, signing and review | Verified owner dashboards, store IDs and credentials |
| CI-11 | Real WebDAV and S3 conditional writes; private Gist recovery-only validation | Disposable remote storage and explicit authorization |
| CI-12 | Exact-attempt stress artifacts, no regressions | Final master matrix |

The PR implements configuration and certification gates, not all of the above real-world acceptance. Never mark a fixture or mapped component as live-tested. CI-05 through CI-11 remain partially open.

## Owner setup

1. Create protected GitHub environments live-provider-test, live-provider-write-test and live-sync-test; restrict deployment to master. Add credentials only in the relevant environment.
2. Register dedicated test accounts and approved OAuth apps. Obtain the actual browser redirect by opening the extension's own developer console and evaluating browser.identity.getRedirectURL() or chrome.identity.getRedirectURL(). Use a stable extension ID; register exact approved callbacks. Trakt production registration requires a controlled HTTPS domain and developer approval; verify whether browser redirects are accepted, otherwise implement a reviewed first-party callback before production use. Never put a client secret in extension code.
3. Supply only the public client IDs for Trakt, SIMKL Auth V2, AniList and MAL in app.config.ts. Rebuild and run installed-extension authorization tests.
4. Run read-only provider checks individually on master before choosing all. Configure expected account identifiers independently. Never log tokens.
5. For the two existing controlled delivery workflows, create separate dedicated entries, enable only the exact approved mutation and inspect the cleanup result. Do not retry ambiguous provider writes. See HOSTED_CREDENTIALS.md for exact selectors and secret names.
6. Use the separate live-sync-test environment for a dedicated HTTPS WebDAV collection. For S3, do not provide production storage credentials until bounded live cleanup tooling is ready. Private Gist is recovery-only; no remote writes are supported.
7. Run the physical acceptance matrix and record OS, browser version, extension build hash, expected/actual results and redacted screenshots. Test real playback, pause/resume/seek/completion, permission refusal and revocation, restart, offline recovery and no duplicate remote history. For each real site, use only authorized content and note unavailable or region-limited cases.
8. Prepare store accounts, initial dashboard submissions and reviewer information. Google requires the initial upload via dashboard before API updates. Chrome uses v2 publisher-scoped endpoints and staged review; asynchronous uploads without a bound draft version require dashboard reconciliation before submission. Confirm AMO extension ID matches manifest and provide the reproducible source archive. Do not upload an unregistered or uncertified build.
9. Populate repository secrets CHROME_PUBLISHER_ID, CHROME_EXTENSION_ID, CHROME_CLIENT_ID, CHROME_CLIENT_SECRET, CHROME_REFRESH_TOKEN, AMO_EXTENSION_ID, AMO_JWT_ISSUER, AMO_JWT_SECRET; populate non-secret RELEASE_POLICY_JSON only with reviewed exact-lockfile digest, allowed licenses, waivers, prior versions and privacy URL. See scripts/supply-chain.mjs. Missing values block tag publication. Run Production configuration preflight manually on master. It checks presence only, not validity or authorization.
10. Reconcile every open acceptance item before authorizing a release. Never tag solely because the PR matrix is green. Keep store submission and reviewer acceptance distinct.

## Provider documentation

- Trakt: https://developer.trakt.tv/docs/create-an-app and https://developer.trakt.tv/docs/pkce
- AniList: https://docs.anilist.co/guide/auth/implicit
- SIMKL: https://api.simkl.org/authentication
- MAL: https://myanimelist.net/apiconfig/references/authorization
- Chrome: https://developer.chrome.com/docs/webstore/using-api and https://developer.chrome.com/docs/webstore/api
- Mozilla: https://extensionworkshop.com/documentation/publish/submitting-an-add-on/ and https://extensionworkshop.com/documentation/publish/source-code-submission/

## Branch reconciliation

On 2026-12-22, PR #64 squashed into master as `cb4effe8b857598a18c6944c55b3ab5aba27b9a1`. It carries the AniList delivery work from PR #62, the production acceptance closure from PR #61, the explicit release dispatch from PR #63 and the provider authorization hardening. PRs #59, #61, #62 and #63 were closed as superseded. The stale remote branches were deleted after confirming their content was in master; `evidence/e4-dom-snapshots` and the Dependabot branches were kept. PR #60's branch tip is not a master ancestor after squash merge; the old ancestry-only cleanup workflow correctly refuses it. The useful changes from PR #59 are already present in master: the corrected lint-step check, provider identity bindings and live readiness checks.

## Evidence and limits

Configuration presence is not live account validation. All secrets remain inaccessible to PR CI. Store credentials are consumed only by master manual preflight or the existing tag release path after exact-commit certification. The new preflight does not dispatch provider mutations, publish a store item, create a tag or perform physical testing. Review and implement remaining engineering in this PR before declaring production readiness.

## Independent engineering follow-up

AniList pins its authorization generation through progress preflight and delivery; Trakt pins the account generation through refresh and retry. A late callback cannot restore a disconnected account. Private Gist is read-only because atomic conditional PATCH is not guaranteed by GitHub REST. WebDAV and S3 retain conditional writes. Chrome v2 checks the returned item and version before staged review, refuses unbound asynchronous uploads and never automatically publishes the staged item. These changes are locally exercised using mocked transport and storage, not live acceptance. No credentials, native playback, Android device, store reviewer approval or hosted results were verified in this batch.
