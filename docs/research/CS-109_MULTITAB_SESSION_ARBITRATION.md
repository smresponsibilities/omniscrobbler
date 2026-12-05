# CS-109: multi-tab arbitration, rewatch heuristics, and SPA-safe session fingerprinting

Status: red-first only. Base: `9d73b71dcc2982826168295096d3e5c3e532ceb3`.

## Contract and invariants

Use authoritative background observations, not arbitrary content assertions:
tab focus/audibility from browser state, document generation from trusted
sender, and PiP only from a validated active media observation. Keep decisions
transactional in the ledger with bounded state and monotonic observation
ordering. A suppressed secondary tab must not end a primary session.

Identity is canonical media key plus tab/document chain and progress continuity.
Preserve occurrence across same-media reload, SPA/quality changes and short
stalls, but never across a distinct canonical media key. Completion is one
commit per occurrence. A backward seek alone is not rewatch intent; require
explicit replay and a new qualifying progress window. Reject late observations
from superseded documents and clock regressions. Reading checkpoint debounce
uses a durable deadline; coalesce rapid page/chapter changes to the latest
validated unit, flush once after quiet period, never fabricate completed units.
Initial quiet period is 2 seconds; retain the existing reading dwell threshold
in the actual tracker integration.

Emit only a fixed suppression enum through the existing CS-102 trusted local
inspector. No media keys, URLs, titles or account identifiers in suppression
evidence. Phase B integrates tracker/background without altering consent,
cancellation or durable occurrence fencing. Browser tests must use actual
audible primary and muted background playback with native reload, assert
one committed occurrence and no extra provider mutation in both browsers.

## Certification

The new suite contains 10 acceptance cases. All must fail for the explicit
missing engine reason on this draft, not for import/type errors or unrelated
exceptions. The independent workflow separates the baseline (1,425 tests at
this base, increasing after later merge-train rebases) from the new suite.
Keep every assertion; implementation must make all cases green. Permanent
browser/release checks, cleanup and exact-head revalidation precede merge.
No production changes, shared audit edits, new required permissions, tags,
or publishing in Phase A. Manual E4 is independent.
