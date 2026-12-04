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

## Expanded test-only matrix

All existing production files and original baseline assertions are unchanged. New tests carry DEF-024–028 names. The independent workflow runs the 1,021 baseline assertions separately, then the full expanded matrix and the calendar slice in UTC, America/New_York and Asia/Kolkata. It rejects a missing baseline assertion, an unexpected test count or a non-assertion error. Permanent CI intentionally stays red at this stage.

The expanded run at `077f24399c8d3b2a799b518dd8add8c17c4fcab9` ([unit evidence](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47313313102), [built popup evidence](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47313313290)) produced 1,049 passing and 37 expected failing unit assertions out of 1,086, with 1,021/1,021 baseline passing and zero type errors. Formatting was not yet clean on that head; exact formatter diffs are applied in the following commit. Expected unit red counts: DEF-024 11, DEF-025 11, DEF-026 6, DEF-027 6, DEF-028 3. The calendar slice produced 7 green and 9 red in each non-UTC zone. Actual Chromium popup/History with isolated local storage, mocked active-tab query and blocked network produced 4 passing and 2 expected failing scenarios (confirmation insertion/deletion after storage updates).

### Scope and limits

- DEF-024: malformed authorities and records, duplicate/missing identities, stale/revoked routes, permission race, stale wildcard query, dynamic DOM serialization and reader routing. The stale-query test is defense in depth, not proof of browser permission bypass.
- DEF-025: real read-function fixtures, invalid duration/position/progress/time/title/JSON-LD, UUID chapter ambiguity, static and brief preview guards.
- DEF-026: actual content main callback harness, fake timers and event targets; pushState polling, popstate/hashchange, double injection, hide/resume, hidden reading, pagehide/unload, delayed old-route response, exact queued event ID and Cancel. Real MV3 worker-to-page toast and browser observer teardown remain E2. No production MutationObserver exists in the inspected content host; do not invent a test against a nonexistent API.
- DEF-027: fixed clocks, distinct UTC months/weeks/days, DST transitions, offset-encoded timestamps, duplicate-day activity and eligibility. No production streak calculator was located; the date-only streak inputs are tested, not a claimed streak implementation. Add a dedicated streak API/UI regression if introducing one.
- DEF-028: server-rendered popup states, active-tab selection and actual Chromium rendering, live confirmation storage changes, explicit empty candidates, chosen alias and cache invalidation, stale confirmation/deletion/undo. Existing guards that pass are retained; do not manufacture failures. Candidate selection and cache invalidation are tested at the real core API, not authenticated provider acceptance. Browser fixture is not full E2 certification.

No production changes until the next exact-head clean red gate is verified. Preserve the original baseline, document any obsolete fixture migration during implementation, and retain browser/release limitations.
