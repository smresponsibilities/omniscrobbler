# CS-106: multi-tier extractor fallback cascade and scheduled Playwright canary

Status: implementation CI certified; post-cleanup CI pending. Base: `9d73b71dcc2982826168295096d3e5c3e532ceb3`.

## Contract and invariants

Structured MediaSession, typed JSON-LD and OpenGraph are tier 1, in that
priority order, with validation of nonempty title and recognized media kind.
Versioned DOM selectors are tier 2. Tier 3 accepts a sanitized recognized
media path and meaningful document title; never infer consumption from a
login, catalog, search or arbitrary landing page. Invalid or conflicting
metadata fails closed. Extraction does not imply capture eligibility.
Use a parser or existing DOM APIs, never executable HTML or script evaluation.

Fixture revisions include original typed selector, drifted selector with
structured metadata, drifted selector with safe path fallback, malformed
JSON-LD, generic login, and query/fragment privacy. Phase B must move the
versioned corpus into explicit fixture files, integrate active adapters and
verify regression assertions. Diagnostics contain only tier and enumerated
fallback reason, no URL, title, query, fragment or telemetry.

The scheduled canary is build/test tooling only. Add adapter-canary.yml on
weekly cron and workflow_dispatch, not pull_request. Use public authorized
pages, no accounts, credentials, paywall bypass or user browsing data.
Bound navigation and concurrency; distinguish network/consent failures
from actual extractor drift. Deduplicate actionable issue reports by
adapter and failure signature; job-level contents: read and issues: write
only for the reporting job. Use stable public fixtures for PR checks, never
make network-dependent canary a merge gate. Extension runtime never sends
breakage reports.

## Certification

The new suite contains 10 acceptance cases. All must fail for the explicit
missing engine reason on this draft, not for import/type errors or unrelated
exceptions. The independent workflow separates the baseline (1,425 tests at
this base, increasing after later merge-train rebases) from the new suite.
Keep every assertion; implementation must make all cases green. Permanent
browser/release checks, cleanup and exact-head revalidation precede merge.
No production changes, shared audit edits, new required permissions, tags,
or publishing in Phase A. Manual E4 is independent.

## Automated certification (2026-12-05)

Exact implementation HEAD `b28a615cbaf2ddf08445b95d998f4b9863ca0743`: [Permanent CI](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47499901319), [independent verification](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47499901560), [release audit](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47499901331), [real-browser journeys](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47499901327), [Trakt Accounts](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47499901316). All five workflows passed. Prettier passed; Oxlint reported 0 errors and 3 existing warnings; type checking reported 0 errors and 0 warnings; 1,451/1,451 unit tests across 92 files (1,438 post-CS-105 baseline + 10 cascade acceptance + 3 integration); both production builds and reproducible release audit passed; web-ext lint reported 0 errors and 1 existing warning. Chromium 10/10, Firefox 7/7, Trakt Accounts 3/3. The inherited CS-105 offline pin and ambiguity journeys passed in both browsers.

Static boundary audit: extractor provenance projects only the tier and closed fallback-reason enum; existing trustedContent and trustedUi gates remain in place. The canary is build/test tooling, scheduled weekly or manually dispatched, not a PR trigger. Only the live job has issues: write; contents: read and persist-credentials: false remain in force. The probe uses fixed public pages and bounded navigation, confirms drift twice and deduplicates open issues. No extension runtime telemetry or user browsing data is sent by the canary. Audited implementation files contain no Unicode noncharacters or unsafe HTML sinks.

Residual scope: live scheduled/manual canary execution and actual external-page availability remain post-merge verification, not a PR gate. Coverage is the shared streaming-adapter path, versioned drift fixture and existing browser journeys; site-specific live selector parity across all adapters is not independently certified. Manual E4 remains independent. PR #38 remains draft pending exact-head post-cleanup CI. No tag or publication.
