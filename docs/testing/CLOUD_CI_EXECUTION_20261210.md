# Cloud-only certification and product backlog

Checkpoint: 2026-12-10, master `75ccf29c99b40ffd496a7c0a3e8500ae8f81e5f7`. All six exact-SHA push workflows passed: [standard](https://github.com/smresponsibilities/omniscrobbler/actions/runs/48555836211), [hosted](https://github.com/smresponsibilities/omniscrobbler/actions/runs/48555836265), [browser](https://github.com/smresponsibilities/omniscrobbler/actions/runs/48555836134), [visual](https://github.com/smresponsibilities/omniscrobbler/actions/runs/48555836121), [Trakt fixtures](https://github.com/smresponsibilities/omniscrobbler/actions/runs/48555836135) and [release audit](https://github.com/smresponsibilities/omniscrobbler/actions/runs/48555836451). PRs #57 and #58 merged. [Master reporter](https://github.com/smresponsibilities/omniscrobbler/actions/runs/48557208786) emitted PASS and uploaded artifact 16411012246; JSON bytes not independently inspected. [Cleanup](https://github.com/smresponsibilities/omniscrobbler/actions/runs/48553988785) logged four verified ancestral deletions. No live provider, physical-device or store certification claimed.

## Phase A: CI before feature development

| ID | Priority | Deliverable and acceptance | State |
| --- | --- | --- | --- |
| CI-01 | P0 | Fix #57 startup readiness race, merge current master, full six-workflow green; verify exact-SHA branch cleanup. | Merged; hosted cleanup logged four deletions |
| CI-02 | P0 | One machine-readable master certification report, exact SHA, push event, latest attempt, six workflows and ten required jobs, critical native step checks, artifact attempt bound to the producing job; reject stale, skipped, missing and failed evidence. | Master PASS verified; release enforcement proposed in follow-up |
| CI-03 | P0 | Authenticate AniList dedicated test account via #57's protected environment, redact results, no writes. | Owner reports environment and token supplied; unverified |
| CI-04 | P0 | Trakt secretless OAuth contract: verify current registration and PKCE requirements; secure hosted authorization and renewal without leaking credentials; rotation and expiry tests. Never use a local callback server as an undisclosed prerequisite. | Owner reports client ID supplied; token pending |
| CI-05 | P0 | Provider test-account delivery contracts: approved fixtures, bounded explicit writes, durable receipts, idempotency, cleanup and reconciliation. Test all enabled providers independently. | Partial fixture coverage; live delivery blocked pending approval |
| CI-06 | P1 | Map 18 remaining components to actual installed-browser journeys. Enumerate every actionable control and state, including hidden, busy, error, invalid input, cancel, reload and keyboard. No automatic full-coverage claim. | 34/52 mapped, all partial |
| CI-07 | P1 | Firefox behavioral parity, native permission grant/denial/revoke, worker/process interruption. Firefox Android where supported hosted tooling can install the real extension. | Partial |
| CI-08 | P1 | Expand live site canaries beyond public fixtures. Validate permission, hydration, real metadata, observation and persisted history. Document regional and login restrictions instead of bypassing them. | Partial; catalog 183 is not live certification |
| CI-09 | P1 | macOS real Music playback and Automation consent; Windows physical player lifecycle; Linux MPRIS already has hosted fixture evidence. | Partial; macOS contract/Windows real OS synthetic fixture green |
| CI-10 | P0 | Real release ZIP identity, provenance, SBOM, policy evidence, store credentials, exact certified master SHA and no release on missing evidence. | Existing tag workflow and audit; store review and stronger combined gate open |
| CI-11 | P1 | Real encrypted sync test endpoints, permission lifecycle and multi-device failure/recovery; controlled credentials only. | Two-profile fixture green |
| CI-12 | P1 | Repeated stress/fault-injection CI, deterministic seeds, artifact retention, negative controls, fail-closed reports. | Partial; no retry-to-green or reduced threshold |

## 18 unmapped UI components

Read `tests/browser/ui-control-inventory.json` before changes. Remaining: AiringWatches, AnilistAccountActions, HardcoverConnect, KOSyncConnect, KitsuConnect, LibraryWorkLink, LongformActivity, MusicCapture, NeoDBConnect, PdfObservations, RyotConnect, TraktDeviceCode, WorkResume, popup App, Confirm, PopupView, DiagnosticPanel and TriagePanel. Some already have evidence in other browser suites. Reuse those journeys only when source-bound coverage and exercised controls are demonstrable. Map individual controls and preserve the manifest's honest partial status until acceptance is complete.

## Credential boundaries

No secrets required for the automated six-workflow matrix or this reporter. The owner reports `live-provider-test`, `CI_ANILIST_ACCESS_TOKEN` and `CI_TRAKT_CLIENT_ID` configured; connector access cannot verify presence or values. Only approved master dispatch may receive them. Do not collect provider passwords, session cookies or personal accounts in fixtures.

After #57 merges, use its credential runbook. Trakt access token requires a separate approved authorization flow; do not assume new applications have a client secret. SIMKL, MAL, Kitsu, NeoDB, Hardcover, KOSync, Ryot, Last.fm, ListenBrainz, webhook and encrypted remote storage follow individually verified test contracts. No bulk secret request before implementation. Store publication credentials and RELEASE_POLICY_JSON are separate from testing.

## Phase B: product work after CI phase

| ID | Priority | Product deliverable and acceptance |
| --- | --- | --- |
| DEV-01 | P0 | Modern provider authentication, token expiry, refresh, revocation, account isolation and safe reauthorization. |
| DEV-02 | P1 | Manga distinct page evidence, direct-last-page rejection, explicit reread near-start gate, local-only delivery boundary, alternate-release review and historical canonical migration. |
| DEV-03 | P1 | Anime special, fractional, absolute/season episode mapping and user-confirmed cross-provider identity. |
| DEV-04 | P1 | Video and reader connector accuracy across live, SPA, lazy and multi-tab cases; truthful verification levels. |
| DEV-05 | P1 | Music real listening evidence, track identity, replay and provider delivery. |
| DEV-06 | P2 | Podcast feed/episode identity, audiobook work/edition/chapter progress and resume. |
| DEV-07 | P2 | Verified additional learning platforms, manual versus observed progress and curriculum identity. |
| DEV-08 | P2 | Broader native media sources, e-readers, games and mobile support without blanket permissions. |
| DEV-09 | P2 | PDF reader workflows, library graph, cross-provider work/edition reconciliation. |
| DEV-10 | P2 | More import formats and migration preview/rollback; remote encrypted sync durability. |
| DEV-11 | P0 release | Chrome and Firefox store-ready builds, accurate permissions and listing, human reviewer gates. |

No development feature changes in the unified certification PR. Use independent PRs with exact-source evidence, documented acceptance and tests for each slice. Existing feature and audit documents are historical evidence; do not close tickets solely because this inventory lists them.

## Certification reporter contract

The reporter listens to completion of the six existing workflows and supports manual dispatch. It reads Actions metadata using a read-only repository token, never downloads or executes artifacts, and checks the exact pushed SHA and latest observed attempt. Every required job must succeed; critical hosted native/reader/UI steps cannot be skipped. Missing or in-progress evidence is PENDING, never PASS. Failed evidence produces FAIL. Each invocation emits a JSON artifact and a human-readable job summary, with explicit exclusions. Multiple reports for the same SHA are snapshots; use the latest evidence after all attempts settle. A green report-generation job with PENDING is not a certified build. The follow-up release workflow requires a fresh PASS for the exact tagged commit before packaging or publication. Its hosted execution is pending; no tag was created.

The reporter uses [GitHub workflow run metadata](https://docs.github.com/en/rest/actions/workflow-runs) and [attempt-specific job metadata](https://docs.github.com/en/rest/actions/workflow-jobs). An artifact must match the attempt of the job that produced it. A job that ran in the latest attempt must have an artifact from that attempt; a job carried over from an earlier attempt keeps its artifact from that earlier attempt. Strict release certification still requires every artifact from the latest attempt, so release evidence still needs a full rerun. No long polling runner or provider credentials required. Same-repository certification PRs also run a read-only API smoke test: the proposed reporter code checks the exact PR base master SHA, not the PR commit, and uploads the report. This exercises actual API metadata before merge without granting secrets or certifying proposed product code. On merge, verify the actual master report reaches PASS for the exact commit; check failure and rerun behavior through fixture tests before relying on it for release.

## Follow-up CI batch

- Dependabot's historical failure is consistent with the required lint step being renamed to `Lint committed source` in standard CI. Preserve exact head/base/attempt and file allowlist; log missing evidence explicitly. Do not treat this as a verified successful merge.
- Reject duplicate critical native steps and evidence changing between the initial and final run listings. GitHub documents that jobs omitted from a partial rerun retain prior outputs: https://docs.github.com/en/actions/how-tos/manage-workflow-runs/re-run-workflows-and-jobs. The reporter therefore resolves each artifact attempt from its producing job, not from the latest run attempt. A carried-over job keeps its original attempt artifact; a rerun job must upload an artifact for the new attempt. Release certification remains strict and requires a complete artifact set from the latest attempt.
- AniList read-only readiness adds a deliberately invalid-token negative control. This is not proof of real token expiration, revocation, dedicated account identity or delivery.
- Trakt's official developer update requires GitHub account linkage by January 1, 2027 and login migration to `auth.trakt.tv` by February 1, 2027: https://github.com/trakt/trakt-api/discussions/1031. The official browser example uses PKCE without a client secret: https://github.com/trakt/trakt-og. Registration and live exchange for this app remain unverified. Do not store authorization codes or refresh tokens in logs or artifacts.
- CI-05 through CI-09 and CI-11 remain open; existing fixture evidence cannot substitute for dedicated accounts, real service observations, permission lifecycle or device acceptance. CI-12 adds deterministic reporter cancellation and skipped-run permutations only; product stress/fault coverage remains open.

The standard CI job repeats queue, encrypted history, reconciliation and destination-conformance fixture contracts under seeds 104729 and 130363. Both runs must pass; there is no retry-to-green. The encrypted merge test exercises 256 unique operations plus duplicate deliveries under two deterministic shuffles. This is local algorithm/fixture evidence, not real remote storage certification.

## Additional CI-only coverage

- CI-04: added a fixture-tested Trakt public-client PKCE protocol helper. Official [PKCE guide](https://developer.trakt.tv/docs/pkce) requires S256, no client secret and an HTTPS callback; [app registration](https://developer.trakt.tv/docs/create-an-app) requires GitHub verification. Production approval and actual callback deployment/authorization remain open. The helper is not wired into the product.
- CI-06: added candidate installed-Chromium journeys for empty account forms, disabled sign-in, credential clearing, airing watch removal and reload, empty observation disclosures, empty triage, popup navigation and diagnostics. Static source-bound mappings remain partial; no claim of full component coverage or passing execution before CI. AniList account actions, Trakt device-code behavior and WorkResume still need mapped journeys.
- CI-07: added real Firefox temporary-add-on disable/enable and runtime reentry via the browser's AddonManager. Permission denial, revocation and Android remain open. [Mozilla Android tooling](https://extensionworkshop.com/documentation/develop/developing-extensions-for-firefox-for-android/) supports web-ext over ADB; an actual APK/emulator installation and behavior proof are still required.
- CI-08: current catalog source contains 183 entries. The two existing public canaries now retain structured outcomes and fail for non-OK results; a master-only opt-in issue report remains separate. Neither probe verifies installed-extension scrobbling; no claim of 183 live canaries.
- CI-11: added real loopback HTTP conditional-request conflict and recovery coverage with two independent transport instances and actual encrypted envelopes. The fixture rewrites the approved HTTPS URL to a disposable local HTTP server; external TLS, real remote accounts and physical-device sync are not certified.

The final inventory now maps all 52 components to candidate partial journeys, including the existing installed-browser Trakt device transport fixture, a disconnected AniList action guard and Journal edition-bookmark lifecycle. This is a static mapping milestone only. The new browser journeys, native restart and network fixture must execute successfully before changing hosted-verification state. The Trakt fixture uses fake transport and is not OAuth registration proof.

## Hosted failure corrections and deeper native coverage

The previous standard run 48560916683 failed only formatting; its exact formatter patch was committed. Hosted run 48560948898 passed Firefox but all three Chromium platforms failed two new journeys: Journal category label lookup and Library selection retained from the preceding journey. The follow-up uses a source-bound category selector and closes the existing Library detail before searching. No assertion or timeout was removed. Firefox adds real host-permission revocation and reload persistence using privileged disposable-profile setup (not a native consent dialog). macOS adds a genuine osascript no-player negative control without launching Music; real playback remains unverified. MAL and Hardcover opt-in account identity reads expand the protected workflow. No live writes or credential acquisition attempted.

## Release and account binding hardening

Standard run 48562304601 failed one Prettier line in the readiness helper; corrected. Hosted Linux and Firefox jobs passed on the same revision at inspection time. Added optional dedicated-account identity binding for the four read probes, with redacted mismatch tests. Added a release artifact gate verifying exact commit, all three ZIPs, SBOM and rebuild/reviewer hash parity. It runs in the PR release audit and again after downloading the publication artifacts. Missing store credentials now block release instead of being reported as a successful skipped upload. No store credentials or publication invoked. No new live mutations, remote storage or physical playback claims.

Added a third live canary targeting a verified Open Library edition page as a negative catalog-consumption control (https://openlibrary.org/books/OL27242141M/Pride_and_Prejudice). Only same-origin GET requests are allowed; no reading is asserted. Added ListenBrainz token validation and expected-username binding, plus repeated Last.fm/ListenBrainz durable delivery fixture testing. Live delivery still requires dedicated approved accounts and independent cleanup contracts.

The public catalog negative canary shares the production book reader-surface predicate, extracted without changing its behavior; it does not execute the full installed extension. This avoids Node's extensionless TypeScript dependency resolution in the standalone canary.

## Final automated evidence hardening

Previous HEAD 8b4fada32ce5966f441dae921b66759a45c5e35a passed standard CI, release audit, Trakt account fixture and visual regression at inspection. No dispatched live provider run was visible. Master certification now verifies the eight required uploaded artifact metadata records across release audit, visual, real-browser and hosted jobs (unique names, nonempty, unexpired, SHA-256 digests), then checks the workflow snapshot again. It does not download or inspect artifact bytes. Tag publishing additionally verifies signed provenance against the exact source commit, tag and release workflow using the official gh attestation verify contract (https://cli.github.com/manual/gh_attestation_verify). Sync now rejects malformed, wildcard or weak ETags rather than allowing an unsafe conditional overwrite; regression tests cover five invalid tag shapes. Every catalog site gains origin-lookalike and credential-bearing URL negative coverage, not a claim of live media support. Store response bodies are no longer printed in errors.

## Bounded live mutation acceptance

The last standard failure was a single formatting difference in the ETag test; corrected using the reported patch. Added a separate protected master-only AniList delivery/restore workflow, exact account and media checks, completion-risk refusal, one bounded increment, receipt/readback verification, conditional restoration and no blind retry after ambiguous outcomes. Five deterministic contract tests cover missing authorization, successful cleanup, wrong account, completion risk, lost acknowledgement and ambiguous cleanup. The workflow is not dispatched; dedicated credentials and explicit approval are required. Provider activity/timestamps may persist after restoring progress. Other provider write contracts and external sync endpoints remain open.

Added separately configured live WebDAV integration using the actual production transport, two clients, real HTTPS conditional create/update/conflict/recovery, unique disposable encrypted data and conditional cleanup. It is outside routine Vitest discovery and protected by a dedicated environment, master-only explicit dispatch and scoped collection credentials. No external endpoint has been configured or exercised. S3/Gist, actual multi-device extension integration and physical playback remain open.

Integrated secretless S256 PKCE directly in the production Trakt adapter (not just a standalone contract): exact callback, state and duplicate parameter rejection, abort guards, exchange, persistence and secretless refresh. Existing device-code fixture compatibility retained for legacy configured secrets. UI waiting message distinguishes browser authorization from device code. The actual live registration and browser sign-in remain unverified. Official provider references: https://developer.trakt.tv/docs/pkce and https://developer.trakt.tv/docs/authentication-oauth.

AniList production callback now rejects foreign redirect URIs, duplicate token/expiry parameters, malformed expiries and denial fragments before persistence. Provider errors are redacted. Standard CI now uploads per-seed JSON stress evidence; the protected provider-read workflow adds an all-provider selection and redacted JSONL artifacts. The all-provider selection is deliberately fail-closed on missing credentials. No new live requests have been made.

Corrected the two WebDAV formatter hunks from run 48566856586 and prevented the stress artifact upload from running when the stress step never started, without allowing missing artifacts after execution. Added opt-in Trakt dedicated account history delivery and exact-ID removal, with five fixture tests for missing approval, identity, preexisting history, lost acknowledgement and cleanup failure. Existing history is never overwritten or deleted. Provider activity/watchlist changes may persist, so this is limited to dedicated accounts. No real provider writes executed. Actual live provider and hardware acceptance remain separate.

## Final implementation handoff (PR 60)

The last standard run 48567478336 failed only on two formatting lines in the Trakt live helper; applied the exact patch. The production AniList adapter now validates the returned entry identifier and confirmed progress before recording successful delivery, and rejects invalid media IDs and media kinds before mutation. Public canaries now run on the full CI label in a same-repository PR without credentials or issue-write permissions; both independent probes must pass. Strict tag certification now also requires the uploaded stress artifact, while the PR reporter can still read historical master reports. Neither a green fixture nor a successful report-generation job certifies live integration.

| Work package | Implemented evidence | Remaining acceptance |
| --- | --- | --- |
| CI-01 | Verified merged-branch cleanup and baseline master matrix | Final PR merge and exact-SHA matrix |
| CI-02 | Exact commit, attempt, required jobs/steps, artifact metadata and snapshot race enforcement | Final master evidence |
| CI-03 | AniList callback, expiry, denied token and expected account binding | Dedicated live read run |
| CI-04 | Production S256 PKCE, secretless refresh and legacy migration path | Registered client and real browser consent |
| CI-05 | Production receipt checks, bounded AniList and Trakt live write/cleanup workflows, existing provider fixtures | Dedicated accounts for each supported provider; disabled providers remain disabled; live workflows not dispatched |
| CI-06 | All 52 component source mappings and installed-browser journeys | Individual control/state coverage not exhaustive |
| CI-07 | Firefox desktop lifecycle, revocation and installed-byte verification | Native permission prompt denial and Firefox Android |
| CI-08 | Catalog origin isolation for all 183 entries; three credential-free public canaries | Live per-site media observation and history, regional/login restrictions |
| CI-09 | Native Linux/Windows fixture lifecycle and macOS no-player control | Real physical playback and macOS Automation consent |
| CI-10 | Release digest, signed provenance, policy, reviewer rebuild and exact master evidence gates | Real store credentials and reviewer acceptance |
| CI-11 | Conditional HTTP fixture, strong ETag safety, protected live HTTPS WebDAV integration | Dedicated external collection, S3/Gist and installed two-device acceptance |
| CI-12 | Deterministic repeats and required stress artifact at tag time | Final exact-revision test execution |

No external account, remote-storage mutation, release tag or store submission performed. The local execution container cannot resolve github.com, so full independent local clone/testing was unavailable. All changes must pass CI and review before merging. The full label is reapplied once after this batch; do not poll or claim completion from queued workflows.

### Final root-cause correction

Exact PR head 3ba8f1f3: release audit, Trakt Accounts, visual and public canary workflows passed; standard run 48568216518 passed lint and type checking but failed three of 2465 tests (2462 passed). All three failures came from a double-escaped strong ETag regex rejecting valid opaque tags. Fixed the regex, checked five accepted and seven rejected values directly with the JavaScript engine, and added five production-transport acceptance cases. Also corrected wildcard host extraction in the catalog test and removed unsafe finally control flow from the WebDAV acceptance test. Added the sixth read-only provider readiness probe (SIMKL authenticated settings and expected numeric user ID; documented API https://simkl.docs.apiary.io/reference/redirect). This is a contract test, not proof of a live SIMKL account. Remaining external and behavioral gates in the preceding table remain open. Full CI requested once after this correction; no polling or merge.

### Attempt-bound release evidence

Verified PR head a6fa145e: release audit, Trakt Accounts, visual regression and adapter canary passed. Standard run 48570147087 failed solely on the WebDAV formatter hunk; applied the exact reported patch. Browser journeys were cancelled and hosted acceptance was pending, not certified. Added explicit GitHub run-attempt suffixes to the nine required release/stress/browser/native/visual artifacts, requiring the exact current attempt in strict release certification. Historical unsuffixed first attempts remain readable in non-release reporting only; partial reruns without a complete new artifact set cannot certify a release. Use rerun all jobs, not failed jobs only, when producing fresh release evidence. Added regression tests for mixed, stale, missing and current attempt evidence. No credentials, external device, provider mutation, merge or release performed. The outstanding external acceptance and individual UI gaps listed above remain open.

## Partial rerun artifact binding (2026-12-22)

Master `d5fb34eb71fa573a4813fe739be23cc8d25d9f9f` passed all six required push workflows after partial reruns: `CS-097b real-browser journeys` attempt 2 reran only Firefox, and `Hosted extension acceptance` attempt 3 reran only macOS. The jobs that did not rerun kept artifacts named with their original attempt, so the report expected missing `e4-screens-chromium-attempt-2` and hosted artifacts for attempt 3. The report failed even though the jobs were green.

The report script now maps each required artifact to its job. A job started in the latest attempt must have an artifact from that attempt. A carried-over job uses its newest artifact at or before the latest attempt. Strict release certification still ignores carried-over artifacts and requires every artifact at the latest attempt. A fixture test covers a partial rerun with mixed attempt artifacts and confirms that a rerun job cannot fall back to an earlier attempt. Local checks passed: `lint`, `check`, 2,526 tests in 149 files, Chrome build, and the certification and release-artifact-gate script tests. No live provider call was made.

## Provider authorization hardening and branch consolidation (2026-12-22)

Merged `feat/release-distribution-dispatch` into the working branch, which brings PR #61 (production acceptance closure) and PR #63 (explicit release dispatch) on top of the AniList delivery work from PR #62. Conflict resolution kept the stronger AniList callback and receipt checks and reused the shared `tokenLifecycle` connection API in Trakt.

Connection isolation and rejected-token recovery now cover AniList, Trakt, Simkl, MAL, Hardcover, KOSync, Ryot and NeoDB. A superseded connect or a disconnect during authorization rejects and cannot save tokens. Trakt and MAL callbacks reject duplicate `code` or `state` parameters, and MAL rejects an `error` parameter. MAL refreshes once and retries a 401 on read or write, clears a token rejected without a refresh token, and never clears a newer token. Hardcover and KOSync use the same connection-generation guard from the token form helpers; a failed verification saves nothing. Hardcover, KOSync, Ryot and NeoDB clear stored credentials only when they still belong to the rejected connection generation, even if the token or credentials have the same value. Static token forms have no redirect callback, so callback validation does not apply to them. Tests cover these paths with mocked transport and storage. Local checks: 2,504 tests in 148 files, `lint`, `check`, Chrome build and Firefox build all pass. No live provider call was made.

PR #64 then squashed into master as `cb4effe8b857598a18c6944c55b3ab5aba27b9a1`. PRs #59, #61, #62 and #63 were closed as superseded. The stale remote branches `feat/anilist-delivery`, `feat/production-acceptance-closure-20261210`, `feat/release-distribution-dispatch`, `ci/evidence-and-provider-boundaries-20261210`, `ci/unified-certification-20261210`, `feat/hosted-provider-readiness-20261210`, `ci/release-gate-provider-contracts-20261210` and `fix/reader-surface-accuracy` were deleted after confirming their content was in master. `evidence/e4-dom-snapshots` and the Dependabot branches remain; Dependabot PRs were not merged.

Remaining acceptance is unchanged: dedicated live provider accounts, native browser permission prompts and Firefox Android, physical playback, real remote sync endpoints, store review, and the P1/P2 product slices DEV-02 to DEV-10. These need credentials, devices or store access and were not attempted here.
