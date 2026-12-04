# CS-098 / E1 authoritative ledger — proposed v1 contract

Date: 2026-12-04. Base: `d221d0179c495eef587af58993d1ba5eeeefdc6f` (merged E0 PR #27). Production implementation is forbidden until the red-first gate is verified. All legacy tests must remain intact.

## Decision record

Use one extension-origin IndexedDB database named `omniscrobbler-ledger`, version 1. Only trusted extension pages and the worker access it; content scripts still cross the validated message boundary. Do not introduce a second write authority or route untrusted content directly to IndexedDB. Keep settings, grants, backend credentials and resolver caches outside the ledger. No credential material in database exports, logs or revision hints. No new extension permissions in this test-only change.

| Store | Primary key | Purpose / indexes |
| --- | --- | --- |
| events | id | Stable occurrence projection; index `byCreatedAt` on [createdAt,id]; status and work/unit references |
| queue | [eventId,backendId] | Frozen per-destination intent, state, attempts, nextAttemptAt, claim token, claimedAt; index by due time and by eventId |
| receipts | [eventId,backendId] | Authoritative outcome, outcomeAt, claim token, error classification; index by eventId and by backend/outcomeAt |
| sessions | key | Tracker checkpoint with occurrenceId, tabId and lastSeenAt; no portable export |
| works | id | Local canonical identity, no title-only destructive merge |
| units | id | Work reference and episode/chapter identity |
| revisions | [eventId,revision] | Occurrence corrections without rewriting accepted receipts |
| meta | key | migrationVersion, revision, format metadata |

A migrated receipt retains the legacy backend ID and unscoped-account provenance. Never infer account identity from current credentials. E3 account-scoped delivery is a separate gate; do not replay legacy receipts or expand frozen destinations. Event rows remain compatible with the ScrobbleEvent projection for existing views; jobs and receipts override stale projected outcome fields. A receipt marked uncertain is not a retryable job. A completed event can exist without a job.

## Transaction rules

Open overlapping readwrite transactions covering all affected stores, not isolated per-key updates. Read/validate within the transaction; write occurrence, session checkpoint, job and receipt changes together, including meta revision. Publish or acknowledge only after transaction complete. An individual request success is not commit. Use synchronous request callbacks or IDB request continuations, never external fetch, timers, storage calls or crypto awaits inside an active transaction. Compute random IDs and read external settings before opening it; revalidate the expected occurrence/claim/generation inside it. Request strict durability where supported and report fallback; no guarantee against device loss.

- Capture: persist occurrence + session checkpoint before resolution; resolution outside transaction with revision/occurrence CAS.
- Enqueue: recheck pending/confirmation/cancel/delete and frozen destination list. Acknowledge only after complete.
- Delivery: claim with unique token and commit before dispatch; perform network outside transaction; commit result only if token still current. Preflight failure is retryable, ambiguous actual mutation is uncertain. Recover orphaned inflight to uncertain without replay; do not invalidate a live claim just because another UI opens. Worker-generation ownership and lock/lease recovery must be proven with forced termination.
- Cancel/delete: atomically close checkpoint and remove actionable jobs; cancel refuses taken/uncertain deliveries. Delete is local, not remote undo. Late results must not resurrect a deleted event; choose a privacy-safe tombstone or conditional no-op. Delete/clear removes receipt metadata for deleted history. No silently discarded acknowledged occurrences.
- Quota or abort: reject without partial writes, keep prior snapshot, publish no successful revision. No storage.local fallback after migration. Retry only known pre-dispatch operations, not ambiguous network writes.

## Migration and authority fence

All entrypoints await a shared migration gate before reading/writing ledger keys. Snapshot legacy history, queue, sessions and legacy session outside IDB under a cross-context exclusive migration lock; prevent legacy writers during cutover. Existing storage.local writers must be switched together. In one transaction deduplicate by occurrence ID, merge queue-only rows and preserve metadata, cancellation, accepted/uncertain outcomes and timestamps; retain active intent only if it really existed. A legacy inflight marker becomes uncertain, never an automatic send. Queue claims/outcomes win over stale history except cancellation cannot authorize new jobs. Contradictory or invalid records are quarantined/reported, never silently dropped or turned into sends. Keep original data untouched until independently validated; marker {key:'migrationVersion',value:1} commits with records. Marker is authoritative, not a local flag. Restart before complete repeats from original; restart after complete does not import again even if legacy snapshot persists. Disable downgrade writes after cutover and document explicit recovery/rollback export, not automatic fallback. Fresh profiles also write marker. Initial large legacy snapshot bounded by prior storage limits; fail visibly on quota.

## Cross-context refresh

Commit monotonic {key:'revision',value:n} in meta with each mutation. After complete publish only revision, via BroadcastChannel and storage.local `ledgerRev` as an advisory wakeup (not a second database). A missed/out-of-order notification cannot roll back state: views read a consistent IDB snapshot on mount/visibility or reconnect; compare persisted revision, discard stale reads. Existing `onLocalChange` history/queue/sessions subscribers must receive equivalent logical invalidation without polling; account error and confirmation error state must survive refresh. Unsubscribe on teardown. Test no notification on abort and after-commit visibility from independent contexts.

## Connection lifecycle and archives

Close on versionchange, clear cached connection on unexpected close, reopen lazily; bounded blocked-upgrade diagnostic, never delete DB to recover. An ordinary close does not emit close; explicitly invalidate cache. Do not hold a connection across extension upgrade assumptions. Legacy v1/v2 JSON import stays inert: no credentials, volatile sessions, resolve cache, grants, pending resolution or active jobs. Preserve accepted/uncertain historical labels; inflight becomes uncertain. Import and export use transactional snapshots; existing local IDs win. No 5,000-row silent eviction. Explicit byte/record limits and quota rejection are preferable to silent truncation. Large streaming archive and keyset pagination performance remain separate E1 slices: measure actual 10k/100k/1m records, report browser/version, p50/p95, memory and database size; no benchmark claim yet.

## Red-first acceptance

Tests use existing enqueue/delete/get/import/export functions, not an unimplemented module or compile error. The pinned dev-only fake-indexeddb package supplies IndexedDB primitives. Unit fault injection aborts a real fake-IDB request transaction and, on the legacy path only, injects the equivalent second-key write failure. An independent primitive rollback test validates the harness. Browser probe uses the built extension, real native IDB from the worker and separate open views; network blocked, no live credentials. It seeds a contract-shaped DB only as a test stimulus after checking application migration. This is not evidence that the app already migrates or writes IDB. Full actual worker termination, forced quota, upgrade/reconnect, capture-before-resolve and scale gates must remain explicit until executed. Do not merge on red. Preserve CS-094 cancellation/uncertainty, CS-095 consent and CS-096/097 live UI invariants.

Primary references checked 2026-12-04:
- https://www.w3.org/TR/IndexedDB/Overview.html (transaction lifecycle, isolation, durability hint)
- https://developer.mozilla.org/en-US/docs/Web/API/IDBTransaction (active/inactive and completion)
- https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API/Using_IndexedDB (upgrade, abnormal close, shutdown limits)
- https://github.com/dumbmatter/fakeIndexedDB (test-only in-memory implementation; not crash durability)

## Dependency integrity verification

The initial pinned lock entry was rejected by frozen-lockfile installation. The [registry metadata run](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47321006171) independently queried the official npm registry for the exact 6.2.5 version and returned the same SHA-512 digest as the downloaded package. Only that verified integrity field was corrected; checksum enforcement remains enabled. No earlier install failure is classified as behavioral red.

## Implementation checkpoint — partial, not approved for cutover

- Verified original application red gate at `494bdf3a`: [independent run](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47321753753), [native browser red gate](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47321753583).
- Foundation implementation at `d2f33476e15808e14b528e22ef4fbb7ffff77200`: [independent run](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47324854350), 1,087 unchanged baseline tests, 14 new foundation tests, 4 passing application contract cases and 9 remaining application failures, no lint/type errors (three prior lint warnings). Atomic commands and indexed queries are implemented in the ledger module; existing history/queue/session application writes have not been cut over. Logical revision notifications are wired; they do not yet prove actual view reads from IDB.
- Isolated native Chromium 136.0.7103.25 [foundation probe at 088f4502](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47325209350) terminated a dedicated worker during migration after an actual successful IDB request while the transaction remained active. The transaction rolled back; migration then succeeded once, retained both occurrences and preserved inflight as uncertain. This is not the actual extension MV3 startup journey. The native quota override did not cause QuotaExceededError, so the native quota gate remains red; the fake-IDB injected quota test passed. Separate scale measurements from quota verification; never mark native quota verified on a successful oversized write.
- No E1 release/merge approval. Existing application storage writers must be migrated together with the boot fence, claim/consent checks, tracker session transitions, backup sanitization, UI projections and bounded queries. The native foundation benchmark is not the final application memory/latency gate. No temporary workflow removal or E2 start until all required evidence exists.
