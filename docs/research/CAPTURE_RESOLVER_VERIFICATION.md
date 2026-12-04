# CS-095A capture and resolver verification

PR #23; verified implementation `df0e8c4720b48b63088a33e58878e5b115cc915a` (2026-12-04).

## Evidence

- [Red-first CI](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47290259548) at `f5f2456`: lint and type check passed; 850 baseline cases green, 26 new behavioral failures and one already passing guard.
- [Permanent CI](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47293098154): lint, type checking, tests, Chromium and Firefox builds, built Firefox extension lint and HTML sink inspection passed.
- [Independent verification](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47293098171): 891 tests across 78 files on unchanged checkout, zero Svelte errors/warnings.
- The twelve added boundary cases cover 30-day TTL before/at/after expiry, 1,000-entry LRU refresh/eviction, shared Firefox tracker consent revoked between AniList and MAL searches and restored for missing-ID fan-out, failure after history persistence before session completion, concurrent sweeps, cancellation/deletion before/during recovery, inert and non-pending history, UUIDv7 backup v1/v2 without exporting or importing volatile session/cache/queue state.
- UUIDv7 timestamp/version/variant and 1,000 same-millisecond IDs are tested. Existing receipt identity is retained on correction.

## Limits and follow-up

The simulated storage fault tests do not prove multi-key ACID durability, cross-context browser locking, real on-page heartbeat response, or live provider correctness. E1 atomic ledger and E2 real browser tests remain mandatory. Legacy unversioned resolve entries are not read; matching entries are removed on decisions. New cache is bounded and kind-scoped. Consent tests use actual guard logic with mocked Firefox permissions and transport, not live requests.

The temporary capture-resolver workflow is removed after verification; the final cleanup head must pass permanent CI before merge.

## CS-095B integration gates

- Serialize permissions removal and site reconciliation; prune revoked origins from the multi-tab sessions map via update, never write legacy session.
- Reject sync-now from a sender with a tab; heartbeat must have a valid matching tab origin and bounded finite MediaState before any tracker mutation. Test trusted extension UI and malformed sender/state.
- Rule edits invalidate resolveCache only, preserving alias and not-media decisions.
- Remove content-script logDecision calls, strip URL query and fragment even when URL logging is enabled, and serialize log appends. Add path/port-qualified blocklist, finite threshold and safe regex tests before implementation.
