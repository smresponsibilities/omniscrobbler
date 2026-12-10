# Testing strategy and audit

**Current cloud-first execution ledger (2026-12-10):** [CI certification and product backlog](testing/CLOUD_CI_EXECUTION_20261210.md). The older audit below is historical where its coverage description differs from verified master results.

**Current repair specification:** [Consolidated Parts 1–4 audit](research/CONSOLIDATED_EXTENSION_AUDIT.md)
contains DEF-001 through DEF-028, dependencies and release gates. CS-092 is merged; all
follow-up IDs remain open. Treat earlier descriptions as historical where they conflict.

**Independent review:** [Cross-platform contracts and security review](research/CROSS_PLATFORM_CONTRACTS.md)
and [external LLM review handoff](research/EXTERNAL_REVIEW_HANDOFF.md). These identify proposed
changes and unresolved security/architecture questions, not shipped features.

**Research evidence:** [Source dossier](research/EVIDENCE_DOSSIER.md) and
[verification matrix](research/DESKTOP_VERIFICATION_MATRIX.md). Claims of support require the
corresponding validation gate, not merely a source link.

Audit of the current default branch: 2026-12-04. Unit and component isolation is intentional; it
prevents shared state and makes failures reproducible. It is not a substitute for user journeys.

## What exists

- Vitest discovers `src/**/*.test.ts` in one command, `pnpm test`. CI uses that command for the
  entire suite, not separately isolated GitHub jobs. Vitest isolates files and may run them in
  parallel. Most files create their own fake browser storage or mocked network/DOM boundary.
- Connector fixtures validate metadata extraction. Backend suites validate mocked API payloads and
  error handling. Tracker, queue, backup and resolver suites cover their own behavior.
- `core/messages.test.ts` already connects tracker, resolver, history and enqueue; it stops before
  actual delivery drain. Its fake storage returns shared object references, unlike browser storage.
- `entrypoints/__tests__/scrobbler.content.test.ts` covers heartbeat and dynamic connector behavior.
  Popup tests render Svelte server markup; they do not click actual controls or execute the browser UI.
- CI checks lint, types, tests and both builds. A successful package build is not a browser journey.
- `run-tests.js` previously ran only three hardcoded files in a Windows path, swallowed failures and
  used CommonJS despite package type module. PR #11 replaced it with a portable wrapper.

## Add a journey layer without replacing focused tests

`core/journeys.test.ts` composes actual tracker, message pipeline, queue, backup, restore and storage
functions. Only storage and external service boundaries are simulated. The storage fake clones
values on read/write to expose missing persistence that shared reference mocks can mask.
The current journeys demonstrate controlled replay to a second fake destination, partial delivery
recovery and cancellation across backup/restore. PR #16 made restored queues inert; explicit
retry is required. The baseline passed 725 tests in 71 files; 11 targeted regressions previously
failed before the backup fix. Existing green tests do not prove real provider or browser behavior. They are not a full migration product or live API test.

| Layer | Purpose | Gate |
| --- | --- | --- |
| Unit | One behavior, edge case, parser and state transition | Existing Vitest suite |
| Contract | Connector and backend shape, request/error/capabilities | Fixtures and mocked requests |
| Integration | Actual modules together, serialized storage, deterministic clock | Journey tests in the same full suite |
| Browser E2E | Install packed Chrome/Firefox extension in a fresh profile, actual UI interactions, permissions and worker lifecycle | Future browser harness, required before claiming verified flows |
| External service | Opt-in sandbox/test account and actual remote receipts | Manual or explicitly provisioned secrets; never production credentials in fixtures |

## Required next journeys

- Fresh install: permission denied, grant, detect, local completion, popup/history, revoke access.
- Multiple tabs, out-of-order heartbeat, pause/resume, seek, same-day rewatch and fractional chapters.
- Crash between every persistence boundary, restart, no lost event and no duplicate remote mutation.
- Queue undo vs concurrent alarm, partial 401/429/503 failure, reconnect and account switching.
- Resolve ambiguity, confirm once, correct original episode only, cancel and delete queued event.
- Backup export, import twice, quota failure, schema migration, rollback, credential exclusion.
- Migration preview no mutations; unsupported/ambiguous items held; destination switch preserves
  local IDs and timestamps; retry only missing receipts; no progress regression.
- Graph: create work and units, link documentary/book/paper/podcast/course, edit title without
  dangling links, repeat consumption, delete with edge cleanup, selective export/restore.
- Real browser tests should use deterministic locally served test pages before external site smoke tests.
  Report fixture-tested separately from live-verified. Test data must contain no private user history.

No need to concatenate all existing tests or remove isolation. Add cross-module journeys and browser
tests on top of the fast isolated checks. Keep reproducible fixtures and intentional fault injection.
