# CS-105: deterministic local ID-graph and offline fuzzy resolution cache

Status: red-first only. Base: `9d73b71dcc2982826168295096d3e5c3e532ceb3`.

## Contract and invariants

Use the existing LedgerDatabase and a dedicated namespaced meta index (or a
versioned schema migration with tests). Index all eleven existing ID namespaces;
IDs are exact, type-normalized and collision-safe. Use tuple keys or an encoded
prefix with an exclusive successor, never a noncharacter sentinel. Cache capacity
is bounded by deterministic LRU, with stable key ordering on equal timestamps.
Keep pins separate from eviction. Persist across close/reopen.

Normalize with NFKC, case folding, NFKD mark removal and whitespace/token
normalization. Combine token, trigram and Jaro-Winkler evidence deterministically.
Initial thresholds: score at least 0.90 and gap at least 0.08; calibrate against
fixtures, not live telemetry. Conflicting known kind/year/episode excludes a
candidate. Distinct IDs within the margin produce ambiguous, even for equal
titles. The existing resolver must not fall through to automatic scrobbling or
a ranker after ambiguity; route to needs-confirmation and the local inspector
using a fixed reason only. No title, URL, query, or account in diagnostic data.

Pins are site/kind/normalized-title scoped, highest precedence, persistent,
portable and removed explicitly on unpin. Validate imports before mutation.
Neither pin nor cache hit nor ambiguity initiates network resolution. A genuine
miss can use the existing provider pipeline and remember validated results.
Preserve existing not-media decisions and consent/permission gates.

Phase B must add real Chromium and Firefox loopback journeys exercising the
production resolver with network blocked on a pin hit and no provider dispatch
on an ambiguous hit. Check same-title remakes, Unicode, deterministic order,
and no destructive migration. Benchmark on a documented fixture; no hard
latency promise is established by this red-first suite.

## Certification

The new suite contains 13 acceptance cases. All must fail for the explicit
missing engine reason on this draft, not for import/type errors or unrelated
exceptions. The independent workflow separates the baseline (1,425 tests at
this base, increasing after later merge-train rebases) from the new suite.
Keep every assertion; implementation must make all cases green. Permanent
browser/release checks, cleanup and exact-head revalidation precede merge.
No production changes, shared audit edits, new required permissions, tags,
or publishing in Phase A. Manual E4 is independent.
