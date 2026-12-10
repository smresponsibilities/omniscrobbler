# Cloud-only certification and product backlog

Checkpoint: 2026-12-10, master `75ccf29c99b40ffd496a7c0a3e8500ae8f81e5f7`. PRs #57 and #58 merged. All six exact-SHA push workflows passed. [Reporter run](https://github.com/smresponsibilities/omniscrobbler/actions/runs/48557208786) emitted PASS with six PASS checks; the downloaded schema-1 JSON artifact independently confirmed the SHA and attempt 1 for every run. No claim of live credentials, writes, store release or physical-device certification.

## Phase A: CI before feature development

| ID | Priority | Deliverable and acceptance | State |
| --- | --- | --- | --- |
| CI-01 | P0 | Fix #57 startup readiness race, merge current master, full six-workflow green; verify exact-SHA branch cleanup. | Merged; four approved branch deletions verified; protected environment acceptance pending |
| CI-02 | P0 | One machine-readable master certification report, exact SHA, push event, latest attempt, six workflows and ten required jobs, critical native step checks; reject stale, skipped, missing and failed evidence. | Merged; hosted PASS and JSON verified; release enforcement pending |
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

The reporter listens to completion of the six existing workflows and supports manual dispatch. It reads Actions metadata using a read-only repository token, never downloads or executes artifacts, and checks the exact pushed SHA and latest observed attempt. Every required job must succeed; critical hosted native/reader/UI steps cannot be skipped. Missing or in-progress evidence is PENDING, never PASS. Failed evidence produces FAIL. Each invocation emits a JSON artifact and a human-readable job summary, with explicit exclusions. Multiple reports for the same SHA are snapshots; use the latest evidence after all attempts settle. A green report-generation job with PENDING is not a certified build. This is not yet a release-enforcement gate.

The reporter uses [GitHub workflow run metadata](https://docs.github.com/en/rest/actions/workflow-runs) and [attempt-specific job metadata](https://docs.github.com/en/rest/actions/workflow-jobs). No long polling runner or provider credentials required. Same-repository certification PRs also run a read-only API smoke test: the proposed reporter code checks the exact PR base master SHA, not the PR commit, and uploads the report. This exercises actual API metadata before merge without granting secrets or certifying proposed product code. On merge, verify the actual master report reaches PASS for the exact commit; check failure and rerun behavior through fixture tests before relying on it for release.

## Follow-up CI evidence hardening

The Dependabot gate used the obsolete step name `Run pnpm lint`; actual master CI records `Lint committed source`. The failed runs (48554783281, 48556677446) exit 1 without a diagnostic. Correct the label, retain exact head/base/attempt and file restrictions, and report missing evidence explicitly. File-policy exclusions still prevent automatic merges and require manual review. This diagnosis is a source/API mismatch, not a traced shell instruction.

The proposed schema-2 report includes individual required job and critical-step evidence; standard CI and Chromium journey step names become explicit gates. Duplicate critical-step names fail closed. Existing report artifacts remain schema 1.

Current first-party Trakt [app registration](https://developer.trakt.tv/docs/create-an-app), [PKCE](https://developer.trakt.tv/docs/pkce) and [OAuth](https://developer.trakt.tv/docs/authentication-oauth) guides distinguish public clients from confidential apps. Public clients can use authorization code + S256 PKCE without a client secret. A public-data-only app cannot sign users in; verify the owner's app capabilities before authorization. Do not collect callback codes, tokens or verifier in public logs or PRs. The existing readiness probe requires an access token, not a client secret. AniList's [authenticated requests](https://docs.anilist.co/guide/auth/authenticated-requests) use a Viewer query, which verifies authentication but not independently approved account identity. Dedicated account binding and live delivery remain separate gates.

### CI-03 / CI-05 account boundary follow-up

Read-only probe reports MATCH, MISMATCH or UNVERIFIED separately from authentication. Expected IDs are independently configured optional protected-environment secrets, never printed. A successful unbound read must not authorize delivery. Invalid AniList IDs and simulated unauthorized/expired credentials are covered by negative contract tests. Actual live credentialed execution is still pending; no test account writes have been approved.

The current destination registry distinguishes ten adapters: Trakt (device OAuth), SIMKL and AniList and MAL (redirect OAuth), Kitsu (disabled), NeoDB (configured instance; new connection disabled), Hardcover (API token), KOSync (userkey digest), Ryot (instance API token), webhook (custom headers). Last.fm, ListenBrainz and encrypted storage are separate surfaces, not entries in that registry. Existing detailed protocol contracts are in CS-096A/B; do not re-enable disabled paths simply to test them. Each live delivery case must independently verify account identity, known media/remote baseline, exact allowed operation, bounded writes, durable receipt and cleanup. No universal claim of idempotency or safe retry after ambiguous dispatch.
