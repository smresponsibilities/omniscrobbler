# CS-106: multi-tier extractor fallback cascade and scheduled Playwright canary

Status: red-first only. Base: `9d73b71dcc2982826168295096d3e5c3e532ceb3`.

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
