# CS-108: two-way incremental reconciliation and MV3-durable rate-limit scheduler

Status: red-first only. Base: `9d73b71dcc2982826168295096d3e5c3e532ceb3`.

## Contract and invariants

Persist an opaque high-water cursor per destination and account generation.
Advance only after a complete verified delta is committed atomically with its
local changes. No timestamp guessing; use provider-specific cursors and overlap
deduplication where necessary. Do not treat unsupported pull endpoints as
successful empty deltas. Use tuple keys or encoded exclusive successor bounds,
not Unicode noncharacters. Keep account state isolated and do not dispatch
against a switched account.

Classify three-way progress against the last verified common base. Compatible
monotonic increases converge, while deletion, identity changes or incompatible
regressions require explicit triage; never overwrite remote history silently.
The acceptance contract exposes a conflict callback for the trusted local
CS-102 triage integration. Real provider mutation remains behind existing
account and consent checks; uncertain writes are not blindly retried.

Persist token bucket balance, refill time and maximum Retry-After deadline in
IndexedDB before publication. Atomic claim transactions prevent concurrent
overspend. Use a bounded shared one-shot alarm or bounded per-destination
alarms, reconcile missing alarms on startup/install, respect Chrome's 30-second
minimum repeat interval and 500-active-alarm cap, and use persisted deadlines
as authority rather than alarm delivery time. Parse delta-seconds and HTTP-date
Retry-After safely, never shorten existing backoff. Recheck CS-099/100 preflight
before every request, including after a wake or account switch. Disabled Kitsu
remains disabled. No telemetry or new required permissions.

Phase B adds real Chromium and Firefox loopback tests for persisted backoff
across reload, delta cursor continuity, zero duplicate writes and fail-closed
permission/account changes. Verify scheduler limits independently of alarm
delivery timing; native browser sleep behavior remains a manual boundary.

## Certification

The new suite contains 18 acceptance cases. All must fail for the explicit
missing engine reason on this draft, not for import/type errors or unrelated
exceptions. The independent workflow separates the baseline (1,425 tests at
this base, increasing after later merge-train rebases) from the new suite.
Keep every assertion; implementation must make all cases green. Permanent
browser/release checks, cleanup and exact-head revalidation precede merge.
No production changes, shared audit edits, new required permissions, tags,
or publishing in Phase A. Manual E4 is independent.

### Live integration scope

AniList is the only live reconciliation provider in this ticket. The alarm rotates over at most five locally known account-bound media IDs per scan; this is not a native server-side delta feed. Divergent progress is presented read-only in the CS-102 triage panel, without converting it to a delivery receipt or scheduling a mutation. Explicit conflict resolution and additional providers are follow-up work. Browser certification of the new scan and reload journey remains required.
