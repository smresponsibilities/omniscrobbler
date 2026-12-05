# CS-105: deterministic local ID-graph and offline fuzzy resolution cache

Status: implementation CI certified; post-cleanup CI pending. Base: `9d73b71dcc2982826168295096d3e5c3e532ceb3`.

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

## Automated certification (2026-12-05)

Exact implementation HEAD `36a41170194e87ab37a972e312140b1c0ccbcacd`: [Permanent CI](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47457393543), [independent verification](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47457393515), [release audit](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47457393580), [real-browser journeys](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47457393533), [Trakt Accounts](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47457393586). All five workflows passed. Prettier passed; Oxlint reported 0 errors and 3 existing warnings; type checking reported 0 errors and 0 warnings; 1,438/1,438 unit tests across 90 files (1,425 baseline + 13 acceptance); both production builds and reproducible release audit passed; web-ext lint reported 0 errors and 1 existing warning. Chromium 10/10, Firefox 7/7, Trakt Accounts 3/3. Both browsers exercised offline pin hits and fail-closed ambiguity with no provider search for the fixture identities.

Static boundary inspection of Confirm.svelte, confirmation.ts, messages.ts, background.ts, message-boundary.ts and the resolver engine, contract and entry point found no literal or escaped noncharacter sentinel or HTML sink. Pin creation is a direct privileged extension-popup operation after a successful confirmation write, not a content-script message endpoint; existing trustedContent and trustedUi checks remain in place. This is a source-level boundary assessment, not a separate adversarial browser penetration test.

Residual scope: the documented sub-5-ms benchmark has not been measured; pin import/export and unpin exist at the engine API level, without a certified standalone user-facing management or backup journey. Manual E4 remains independent. PR #36 remains draft pending exact-head post-cleanup verification; no tag or publication.
