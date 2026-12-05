# CS-107: zero-knowledge E2EE CRDT ledger sync over BYO zero-cost storage

Status: combined implementation CI certified; post-cleanup certification pending. Original red-first base: `9d73b71dcc2982826168295096d3e5c3e532ceb3`.

## Contract and invariants

Use Web Crypto PBKDF2-SHA256, at least 600,000 iterations, random 16-byte
salt, AES-256-GCM and a fresh 12-byte nonce per chunk. Bind version, key
generation, KDF parameters and chunk identity/order to canonical AAD.
Validate encoding and size/KDF bounds before expensive work. Never reuse
nonces; use independent random salt on rotation. Wrong passphrase, header
tampering or bit flips fail closed without mutation. Rotation creates a new
key generation; do not destroy the old generation before verified replacement.
Keys/passphrases are not sent or stored as plaintext in extension settings.

Use a durable HLC operation log with globally unique device-operation IDs.
Merge is commutative, associative and idempotent with canonical ordering;
retain tombstones and concurrent conflicting evidence until safe resolution.
Duplicate operation IDs with inconsistent payloads fail closed. Imported
occurrences, pins and triage evidence never queue provider delivery. Do not
synchronize credentials, active claims or private transport configuration.
Reconcile pins after CS-105 and maintain CS-102 account-bound receipt safety.
Use authenticated manifests to detect rollback/truncation where possible;
malicious storage can deny service or withhold updates and cannot guarantee
availability or complete history without external trusted state.

Gist (secret/unlisted, not inherently private), WebDAV and S3/R2-compatible
transport are opt-in, user-supplied and potentially subject to provider quotas
or charges. Do not claim guaranteed free or private cloud service. Gate every
operation on trusted UI or explicitly authorized background policy, optional
host permission and approved endpoint; no credential leakage to redirects.
Use conditional writes/ETags or equivalent conflict-safe append protocol.
The store sees ciphertext and necessary envelope metadata only. Preserve
current required manifest permissions and align privacy disclosures.

Phase B must add actual two-device Chromium/Firefox loopback convergence,
tamper rejection, persistence and transport failure cases; test optional
permissions and ensure no duplicate provider writes. No live external
network is necessary. No new required manifest permissions are authorized.

## Certification

The new suite contains 15 acceptance cases. All must fail for the explicit
missing engine reason on this draft, not for import/type errors or unrelated
exceptions. The independent workflow separates the baseline (1,425 tests at
this base, increasing after later merge-train rebases) from the new suite.
Keep every assertion; implementation must make all cases green. Permanent
browser/release checks, cleanup and exact-head revalidation precede merge.
No production changes, shared audit edits, new required permissions, tags,
or publishing in Phase A. Manual E4 is independent.

### Production preview boundary

Manual history synchronization is append-only and imports only inert portable occurrences. Remote tombstones are retained in the encrypted log but do not delete local history. Existing local records are not overwritten. Private Gist selection requires an existing private, non-truncated encrypted sync object and ETag; this does not create a public or empty Gist. Pin and advisory triage projection are implemented and two-device loopback browser evidence passed; no remote audit is allowed to authorize delivery.

### Pin and triage projection

Missing user pins are imported using the CS-105 resolver validator; different pin choices for one lookup fail closed rather than silently overwrite a local decision. Imported CS-102 audit evidence is stored in a separate advisory projection and rendered in Options, never in the authoritative receipt/audit namespace. Remote tombstones suppress projection without removing existing local records. The cross-store projection is not atomic with history import; a successful conditional remote write can be retried to complete a failed local projection. Both real-browser combined journeys passed.

## Automated combined implementation checkpoint (2026-12-05)

Exact combined implementation HEAD `7616d7979ec8c4fe592a0e9ea65f2bd86b5bd903`: [Permanent CI](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47538311919), [independent verification](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47538312064), [release audit](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47538311913), [real-browser journeys](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47538311993), [Trakt Accounts](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47538311937). All five passed. Prettier passed; Oxlint 0 errors / 3 existing warnings; Svelte check 0/0; 1,497/1,497 unit tests (1,481 baseline + 15 acceptance + 1 history regression); Chrome and Firefox production builds passed; web-ext lint 0 errors / 1 existing warning. Chromium 13/13, Firefox 10/10, Trakt 3/3. Both browsers passed inherited CS-108 durable cooldown/cursor and CS-107 encrypted two-profile convergence and tamper/wrong-passphrase rejection, with inert imports and no replay. Chrome double-build SHA-256 `5feab49c3d0a5f2557ca50069c29739c9b5b0d61323e9c8ad5557825c164ac92`; Firefox double-build and AMO reviewer rebuild SHA-256 `0bf5eee5d11d2329c6a0b0b576fbff998ae7d4b194b3fe752b945a00570cd235`. Release bundle audits reported zero issues.

Static source review of the sync engine, history/state projection, resolver and Options components found no literal or escaped U+FFFF or new HTML/eval sinks. No required manifest changes. Transport requires trusted Options context, explicit endpoint approval and optional host permission; request credentials and passphrase remain transient, not saved to storage. Remote audit projection cannot authorize a receipt change or delivery. Existing Svelte compiler HTML expression is the one reviewed lint exception.

Residual scope: append-only manual synchronization of occurrences, missing pins and advisory triage evidence. Remote tombstones do not delete local records; conflicting pins fail closed rather than overwrite local decisions; triage evidence is not authoritative receipt state. Local projections are not atomic across stores. Live BYO-provider behavior, native permission prompts, key rotation/rollback resistance beyond authenticated envelopes and complete deletion propagation are not independently certified; malicious storage may withhold history. Manual E4 remains independent. No tags or publication.
