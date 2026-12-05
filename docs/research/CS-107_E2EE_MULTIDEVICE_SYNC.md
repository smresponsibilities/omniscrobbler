# CS-107: zero-knowledge E2EE CRDT ledger sync over BYO zero-cost storage

Status: red-first only. Base: `9d73b71dcc2982826168295096d3e5c3e532ceb3`.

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

Manual history synchronization is append-only and imports only inert portable occurrences. Remote tombstones are retained in the encrypted log but do not delete local history. Existing local records are not overwritten. Private Gist selection requires an existing private, non-truncated encrypted sync object and ETag; this does not create a public or empty Gist. Pin and triage projection and two-device browser evidence remain merge blockers; no remote audit is allowed to authorize delivery.

### Pin and triage projection

Missing user pins are imported using the CS-105 resolver validator; different pin choices for one lookup fail closed rather than silently overwrite a local decision. Imported CS-102 audit evidence is stored in a separate advisory projection and rendered in Options, never in the authoritative receipt/audit namespace. Remote tombstones suppress projection without removing existing local records. The cross-store projection is not atomic with history import; a successful conditional remote write can be retried to complete a failed local projection. Browser certification is still required.
