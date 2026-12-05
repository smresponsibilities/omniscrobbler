# CS-109: multi-tab arbitration, rewatch heuristics, and SPA-safe session fingerprinting

Status: implementation CI certified; post-cleanup CI pending. Base: `9d73b71dcc2982826168295096d3e5c3e532ceb3`.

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

## Automated certification (2026-12-05)

Exact implementation HEAD `a2d87e7e09ed55bbb0e6516afa7ee903330e7466`: [Permanent CI](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47501472962), [independent verification](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47501472964), [release audit](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47501472999), [real-browser journeys](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47501472993), [Trakt Accounts](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47501472956). All five workflows passed. Prettier passed; Oxlint reported 0 errors and 3 existing warnings; type checking reported 0 errors and 0 warnings; 1,462/1,462 unit tests across 94 files (1,451 post-CS-106 baseline + 10 arbitration acceptance + 1 reading-debounce regression); both production builds and reproducible release audit passed; web-ext lint reported 0 errors and 1 existing warning. Chromium 11/11, Firefox 8/8, Trakt Accounts 3/3. Both browsers passed the inherited CS-105 offline pin/ambiguity journey and the CS-109 native audible primary/muted secondary and reload deduplication journey.

Static boundary audit of the arbitration engine, reading test, tracker, messages, background, content entry point and browser workflow found no literal or escaped Unicode noncharacters or unsafe HTML sinks. Existing trustedContent and trustedUi gates remain; focus and audibility use browser tab state. Extraction provenance, ambiguity routing and arbitration evidence coexist after rebase. Both browser runs passed with the virtual audio sink. Suppression reason is a closed enum.

Residual scope: PiP, explicit rewatch and reading quiet-window behavior have isolated acceptance/regression evidence, not separate end-to-end native browser journeys for every permutation. The reading regression proves persisted quiet gating and one final checkpoint; it does not independently certify every reader adapter or real-world dwell timing. Physical device/browser variations and manual E4 remain independent. CS-106 scheduled live canary execution remains unverified. PR #37 remains draft pending exact-head post-cleanup CI. No tag or publication.
