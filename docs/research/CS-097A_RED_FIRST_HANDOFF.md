# CS-097a red-first handoff (2026-12-04)

Base: `cbf64cebfd4d79d4fac98658519560face7f3196` (squash merge of PR #26). CS-096B implementation and mocked contract/browser interaction gates passed; live provider acceptance, MAL provisional status and E1/E2 release gates remain open. [Implementation evidence](CS-096B_PROVIDER_CONTRACTS.md), [post-cleanup CI](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47311041403), [post-cleanup Trakt](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47311041485).

Scope: DEF-024–028 only, in narrow red-first slices. See [audit Stage 6](CONSOLIDATED_EXTENSION_AUDIT.md) and [tickets](../TICKETS.md). Do not mark a defect complete based on a plan or an unverified test.

| Defect | Next verification |
| --- | --- |
| DEF-024 | Curated entries, narrow permissions, prioritized reading routes, no full-page serialization. |
| DEF-025 | Real read-function DOM fixtures, metadata arrays, reader paths, observed consumption. |
| DEF-026 | Hidden/resume, invalidation, SPA and last-read grant boundaries. |
| DEF-027 | UTC month/week boundaries, completion eligibility, rendered statistics. |
| DEF-028 | Confirmation resolver, error recovery, exact occurrence edits, retry countdown, first-run affordances. |

Initial red candidate: DEF-027 fixed-clock March 31 fixture. Existing `monthlyCounts` offsets months without normalizing day, so February can roll into March. No production changes in this opening commit. Verify the exact-head expected behavioral assertion and 1,021 baseline tests before implementation. Other cases and browser coverage remain to be added and verified. No live-site or store approval claims.
