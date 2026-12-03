# DEF-004 — Firefox release and consent gate

Status: implementation in progress, not store-ready. Baseline b38daaa1 includes PR #18. No AMO submission authorized.

Mozilla [built-in data consent](https://extensionworkshop.com/documentation/develop/firefox-builtin-data-consent/) (page updated October 18, 2026) requires new submissions from November 3, 2025 to declare external transmission. Optional categories are not granted automatically: the extension must request them in a user gesture and check grants before sending, including after revocation. Desktop support begins in Firefox 140. [Manifest reference](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/manifest.json/browser_specific_settings).

Candidate owner-domain Gecko ID replaces the template ID in pre-release builds only. Public AMO search did not find OmniScrobbler; direct ID lookup was unavailable. The existing HUMAN-GATES register marks AMO registration outstanding. Confirm no published or unlisted identity before release; changing ID may create a separate extension storage namespace. Existing test/development installations need a portable backup first.

## Data categories and remaining runtime enforcement

Local history needs no external transmission. Candidate optional categories: authenticationInfo for account authentication credentials; browsingActivity for visited URLs when transmitted; websiteActivity for consumption/reading interaction; websiteContent for titles and candidate metadata. The exact taxonomy must be reviewed against minimized final payloads; do not treat all optional data as granted by a site permission or account connection. No telemetry.

- Accounts and each inline connect/test form: request applicable optional data consent synchronously from a user gesture, then enforce at transmission time. Preserve local-only use and clearly indicate denial.
- Background resolver/drain, popup confirmation search, and optional AI: check actual granted data types before outbound requests. On missing/revoked grant, hold local work, do not erase credentials or retry blindly. Do not conflate transport consent with destination-specific opt-in.
- Use a shared typed helper with grant/deny/revoke tests, and real Firefox grant and revocation tests. Older Firefox must not silently transmit without consent. Candidate minimum desktop version 140; Android not validated.
- Review and correct PRIVACY.md against actual code (storage.local is not guaranteed encrypted, legacy password and OOB flows exist, optional AI/community and custom endpoints need explicit disclosure). DEF-007/008/022 remain open.

This first commit adds candidate manifest metadata and a built Firefox lint gate; it does not claim runtime consent enforcement. Keep DEF-004 open and the PR unmerged until the relevant requirements are implemented and checked. No fake declaration of no optional data transmission and no store approval claim.

## Initial CI evidence

[Run 47227782247](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47227782247) passed all existing gates (758 tests across 71 files) and web-ext lint with 0 errors, 0 notices, 2 warnings. The Android minimum-version warning requires 142 rather than inheriting desktop 140; add an explicit minimum without claiming Android support. The generated content-script bundle also triggered UNSAFE_VAR_ASSIGNMENT for innerHTML; trace the assignment to source and review its sanitization under DEF-025/026 (do not suppress). No runtime consent or store submission was verified.

## Runtime implementation slice

Use WXT's build-target flag, not a Chromium call with an unknown schema key. Check getAll/contains at transmission time; invoke request directly from a user gesture without an asynchronous capability check first. On unsupported Firefox, deny rather than bypass. Current payloads include titles extracted from web pages (websiteContent) as well as consumption (websiteActivity) and credentials (authenticationInfo); webhook additionally sends URLs (browsingActivity). Mozilla's taxonomy includes text, not merely raw DOM, and API keys/headers are authentication material. Keep all four optional declarations, with per-feature subsets and no required transmission. Further minimize payloads and category requests when the backend contracts are revised. Queue checks skip denied destinations rather than exhausting retries or disconnecting; guarded transports recheck before each fetch, including token refresh. This does not repair existing queue state-machine defects. Real browser grant/deny/revoke proof and remaining unsafe remote feed containment are still required.
