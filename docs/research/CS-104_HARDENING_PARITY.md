# CS-104: Crash-safe storage, multipart restore and browser parity

Status: automated implementation certified; post-cleanup CI and merge pending. Base: `04bfb6c8ee70b0e32c7fb7bc5f77ec6bb69d4329`.
The baseline commit records 1,395 unit tests, Chromium 7/7, Firefox 4/4 and Trakt 3/3.
See [CS-101](CS-101_STREAMING_EXPORTS_ANALYTICS.md) and
[CS-102](CS-102_INSPECTOR_UNCERTAIN_TRIAGE.md) for the unresolved scope. The Manual E4
gate remains independent; neither a red nor a green automated checkpoint authorizes release.

## Scratch ownership and recovery

LocalExportStage currently allocates a separate IndexedDB database named
omniscrobbler-cs101-export- plus a UUID. Ordinary abort deletes it; a killed process
can leave it behind. Register each new partition in the authoritative ledger meta
store before creating it. Record exact generated name, opaque owner/fence, monotonic
persisted epoch and expiry. Allocate epochs transactionally; renewal and release
must compare the exact generation. Never use a process-local counter as authority.

Use a cross-context exclusive ownership primitive (for example Web Locks where
supported) that survives worker suspension and is released by process death.
Hold ownership throughout export, publication and downloads. Sweep only a positively
identified, expired owned partition after obtaining the same lock and rechecking
the epoch under the durable fence. Treat blocked deletion as pending, not success;
keep a retryable tombstone until deletion completes. Unknown databases, active
locks and fresh leases are not candidates. Clock rollback may delay reclamation,
never authorize earlier deletion. No prefix-only deletion of legacy databases:
document safe migration or explicit cleanup for unregistered pre-CS-104 orphans.
The startup sweep must be bounded, retryable and must not block normal ledger use
indefinitely. Test registration-before-creation, race, renewal, stale release,
crash/reopen and repeat sweep. Native process termination is a separate browser gate.

## Multipart format and restore

Keep the existing v2 single-file importer and its limits. The new manifest format
is versioned separately (schemaVersion 2, portable-backup-v2-chain). Each part is
valid v2 portable JSON, at most 8 MiB and 1,000 records; enforce byte bounds on UTF-8,
not character count. Manifest entries are contiguous one-based indices with exact
filename, length, occurrence count and lowercase SHA-256. The chain starts with
64 ASCII zeroes. For each entry compute SHA-256 of the UTF-8 JSON array
[previousChainHash, index, filename, bytes, occurrenceCount, sha256]. The final
digest is chainSha256; occurrenceCount is the sum. This detects accidental
corruption and order changes, not authenticity against an attacker who can replace
the entire manifest and all parts. No secret or credential metadata is included.

Require the manifest and exactly the ordered parts; reject wrong names, duplicate,
missing, extra, reordered, oversized or tampered parts, invalid descriptors,
invalid portable records and nonmatching totals. Validate all parts before visible
mutation; stage verified records in bounded local storage, then make a single
atomic ledger commit or an equivalent reader-invisible transaction fence. A
crash, cancellation or quota failure before publication leaves prior history,
receipts and queue unchanged. No whole-archive in-memory concatenation. Duplicate
occurrence IDs inside an archive are invalid; reimport is idempotent, existing
authoritative local records win, imported historical labels do not create active
jobs or overwrite account-bound receipts. Do not bypass portable field validation
or leak URLs with query credentials. Import must never dispatch a request. Use
revision fencing and bounded scans; explicitly document physical quota limits.

## Destination-stage diagnostics

Reuse the existing trusted producer and document-generation boundary. Project
only the allowlisted discriminated evidence in the typed contract; no arbitrary
message, raw URL, account ID, token, title, header, body, error, claim token or
provider response. Correlate using existing trusted local tab/document context
when available; background-only delivery must not invent a tab. Surface actual
preflight rejection, backoff, account generation mismatch, HTTP class/transport
and durable settlement. Record no fabricated reason for skipped stages. Preserve
the existing 32-per-tab, 256-global and 30-minute retention limits; reject
invalid destination IDs and Unicode noncharacters, discard stale generations.
No new content-script RPC, telemetry, HTML sink or permissions. Diagnostics must
not change delivery, consent, retry or account ownership semantics.

## Native browser acceptance (both Chromium and Firefox)

Extend existing E2 scripts and loopback fixtures, never replace their baseline
assertions. Use isolated disposable profiles, deny non-loopback traffic and no
real credentials. Use actual built extension UI, IndexedDB, SDK and local provider
HTTP; fixture setup is not evidence of native permission prompts.

1. Start a large export, persist at least one scratch part, terminate the actual
   browser process without graceful extension cleanup, restart the same profile
   after expiry and observe removal by startup sweep. Keep a concurrent fresh
   export and an unrelated database intact. Test blocked deletion and eventual retry.
2. Export greater than 8 MiB of valid portable records to real downloaded files;
   verify actual lengths, SHA-256 chain and total records independently. Restore
   ordered parts to a clean profile; compare occurrence IDs and historical labels,
   assert zero provider writes or active delivery jobs. Reject missing, reordered
   and tampered parts; terminate mid-restore and verify pre-commit or complete
   state, never partial publication. Reimport idempotently.
3. Run explicit Retry Once on a seeded uncertain receipt through the real registered
   loopback SDK. Assert exactly one provider mutation, settlement and visible
   diagnostics; duplicate click, stale account, revocation and lost response
   preserve existing CS-102 guarantees.
4. Repeat category-specific registered adapter delivery: Reading (Hardcover or
   another enabled reading adapter), Anime (AniList or another enabled anime
   adapter), Ryot CE and KOSync. Fixture must implement actual request/response
   shapes and assert method, intended identity/progress and mutation count.
   Verify successful receipt, rate limit, preflight denial and uncertain outcome
   where supported, including destination-stage inspector evidence. No dummy
   transport success or live provider writes.

Record exact case counts, browser versions, profile lifecycle evidence, manifest
digests and request logs with secrets removed. Keep existing Trakt and release
audit workflows. Native permission dialogs, representative live sites, real
provider acceptance and store reviewer checks remain Manual E4.

## Red-first and implementation sequence

The new test file loads a future engine through the same eager glob pattern as
CS-102 and CS-103. All acceptance cases should fail for the explicit missing
engine reason at this checkpoint, not import/compile failures. The independent
workflow runs baseline separately and checks the failure reason of every red
case. Red proves the contract is missing, not that any feature works.

Slice 1: durable scratch registry, lease lifecycle and startup recovery.
Slice 2: bounded archive generation, verification and atomic restore.
Slice 3: trusted destination diagnostics and real browser parity.
Keep old tests unchanged; record exact-head automated evidence and remove the
temporary workflow only after independent green verification. No master, tag or
store publication changes in this ticket's red-first commit.

## Slice 1 implementation checkpoint

The scratch registry stores monotonic epochs in ledger meta and registers names before
creation. Export staging holds a cross-context Web Lock through publication and part
reads; startup sweeps are asynchronous and retain a deletion tombstone on blockage.
Unknown legacy scratch databases are not deleted automatically. Multipart manifests
now carry the ordered SHA-256 chain. Restore stages bounded sanitized parts in a
private ledger meta namespace under a scratch lease, then publishes all new events
and one revision in a single IndexedDB transaction. Historical labels are preserved
on events without synthesizing authoritative receipts. Existing
records are preserved and no delivery jobs are created. Browser quota and transaction
limits can reject the complete restore without partial publication. Existing single-file
import is unchanged. Backup UI for selecting an ordered manifest and parts, real
process-kill evidence and actual browser parity remain for the subsequent integration
slice. Destination diagnostics intentionally remain unimplemented. Fixture setup now
installs IndexedDB key ranges and the real migration marker; no test assertions changed.
The independent gate requires exactly 20 passing and 10 explicit diagnostic reds,
or all 30 passing once implemented. Exact results await CI.

## Slice 2 integration checkpoint

The Slice 1 receipt regression was traced to importing historical delivery labels as
new authoritative receipts. Multipart restore now preserves those labels on events
without synthesizing receipts. The original account-bound receipt remains untouched.
Destination evidence is projected into the existing bounded inspector journal and
associated only with trusted capture event/document bindings. Actual SDK responses,
transport exceptions, verified preflight conditions, committed settlement and retry
deadlines are reported; no provider payloads or credential fields are persisted.
The Options UI now supports manifest-plus-ordered-parts atomic restore. Full native
termination and category-specific loopback certification remain outstanding until
browser harness coverage and CI establish them.

Added loopback queue-delivery journeys in both browsers for Hardcover (novel),
AniList (anime), KOSync (manga), Ryot CE (movie) and Webhook (movie), plus Firefox
manual single retry through the real triage UI. Fixed-provider endpoints are
redirected only in disposable fixture builds; normal production build and lint
remain separate. No active music/audio adapter exists. Both browser harnesses now exercise actual multipart downloads, hash checking,
reversed-order rejection and atomic restore through Options. Native process-kill
reclamation remains a separate outstanding gate; no certification is claimed.

## Automated certification (2026-12-05)

Exact certified implementation HEAD `8676324e04389c8c9f4c3c09e3fce813df1d6a15`: [Permanent CI](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47446096601), [independent verification](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47446096586), [release audit](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47446096481), [real-browser journeys](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47446096477), [Trakt Accounts](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47446096590). All five workflows passed. Permanent CI verified Prettier, Oxlint (0 errors, 3 existing warnings), type checking (0 errors/warnings), 1,425/1,425 tests across 89 files, both production builds, and web-ext lint (0 errors/notices, 1 existing reviewed compiler warning). Independent verification separately certified 1,395 baseline and 30 CS-104 tests (8 scratch, 12 archive, 10 diagnostics). Source diff inspection against the base found no added application HTML sink or literal or escaped noncharacter sentinel.

| Browser evidence                            | Chromium     | Firefox        |
| ------------------------------------------- | ------------ | -------------- |
| Prior journey groups                        | 7/7          | 4/4            |
| CS-104 category delivery group              | Pass         | Pass           |
| CS-104 multipart round-trip group           | Pass         | Pass           |
| Total logged journey groups                 | 9/9          | 6/6            |
| Reading: Hardcover novel                    | Pass         | Pass           |
| Anime: AniList                              | Pass         | Pass           |
| Manga: KOSync                               | Pass         | Pass           |
| Self-hosted: Ryot CE                        | Pass         | Pass           |
| Webhook                                     | Pass         | Pass           |
| Live single retry                           | Pass (Trakt) | Pass (Webhook) |
| Multipart download above 8 MiB              | Pass         | Pass           |
| Part SHA-256 and length verification        | Pass         | Pass           |
| Reverse-order rejection without publication | Pass         | Pass           |
| Restore 1,150 deleted fixture occurrences   | Pass         | Pass           |
| Native OS process-kill scratch reclamation  | Manual       | Manual         |

Trakt Accounts passed 3/3 in its separate mocked transport probe. Browser counts refer to logged journey groups, not individual assertions or providers. Category delivery uses seeded queue records and real SDK/loopback HTTP, not full capture for every category. No active music/audio destination adapter exists. Actual browser tests verify part digests and ordering, not every unit-level tamper/missing/chain fault. Native process-kill recovery, interrupted-restore verification, comprehensive per-provider live diagnostic failure-path evidence and Manual E4 remain outside this automated certificate. No live-provider acceptance, native permission prompts, store acceptance or release is certified.

| Unsigned archive                | SHA-256                                                            |
| ------------------------------- | ------------------------------------------------------------------ |
| Chrome (both builds)            | `29d1aaea189a5f043b00d49b8f13060cacd8602443ceabbaffb97d6b7ba68eba` |
| Firefox (both builds)           | `8c389ee6dea002d0b57636880732ebc4b70cd6ead9ce33d922b126b2c89a202e` |
| AMO reviewer source             | `6e3a8953b78aade3fe55faba31efa45d88b885897a8b38a46134021327899909` |
| Firefox rebuilt from AMO source | `8c389ee6dea002d0b57636880732ebc4b70cd6ead9ce33d922b126b2c89a202e` |

Release audit returned passed: true, exitCode: 0 and issues: []. Extracted-ZIP hygiene, byte equality and reviewed Svelte compiler provenance passed. Source-package digest changes with the source commit.

PR #35 remains draft pending post-cleanup exact-head CI and authorized squash merge. Manual E4 remains unchanged.
