# CS-095B permission and privacy verification

PR #24; verified implementation `adb9ae7400bb7b8ae41bf856c80555ec59e359a4` (2026-12-04).

## Exact-head evidence

- [Behavioral red run](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47295267488) at `e6bf838`: lint and type checks passed; 891 baseline tests passed, 31 new behavioral failures, four already-passing guards (926 total).
- [Permanent CI](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47298772486): lint, type checks, tests, Chromium and Firefox builds, built Firefox extension lint and HTML sink inspection passed.
- [Independent verification](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47298772549): 926 tests across 79 files passed on the unchanged checkout; Svelte reported zero errors/warnings; lint reported three non-blocking warnings and zero errors.

DEF-016 and DEF-017 are implemented and verified within the agreed PR B scope. The temporary independent workflow is removed after this gate; final permanent CI must pass on the cleanup head before squash merge.

## Scope and limitations

Explicit site intent is separate from API grants. Legacy registrations are not evidence of user tracking intent, so upgrading users may need to explicitly re-enable previously tracked sites. This is a deliberate fail-closed migration. Permission normalization removes ports; blocklist matching retains explicit ports. Session cleanup uses parsed host/scheme matching rather than URL-prefix matching. Sender and MediaState validation, registration serialization, rule-cache invalidation, finite thresholds and log redaction are covered by mocked regression tests. The structural regex guard rejects the tested unsafe forms but is not a proof of linear execution for all regular expressions. E2 must verify actual browser permissions, worker/content messaging, injection and revocation behavior; E1 atomic ledger and E2 release gates remain separate.

## CS-096 handoff

Proceed only after PR #24 merges. Prefer two serial PRs with red-first contract tests.

- PR A: DEF-018 Simkl AUTH V2 and anime serialization; DEF-019 MAL OAuth/form encoding and high-water checks; DEF-020 Trakt history contract and device-code UI.
- PR B: DEF-021 Hardcover GraphQL/OAuth and 403 throttling; DEF-022 Kitsu ROPC removal, NeoDB shelf/OAuth, AniList high-water, KOSync GET-before-PUT, webhook idempotency and sanitized payload, placeholder config guard; DEF-023 account error persistence.

Read current official provider documentation before constructing each contract test; record dated sources and distinguish verified request/response shape from unsupported assumptions. Mocked transport tests are contract-shape verification only. Live verification requires opt-in sandbox traces, not production credentials or unsolicited remote writes. Preserve queue/consent/endpoint invariants and keep PRs serial.
