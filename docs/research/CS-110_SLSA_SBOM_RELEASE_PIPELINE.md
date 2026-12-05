# CS-110: SLSA build provenance, CycloneDX SBOM, and CWS/AMO dry-run gate

Status: combined implementation certified; cleanup pending exact-head permanent CI.

## Contract and invariants

Generate CycloneDX 1.5/1.6 JSON deterministically from the actual frozen pnpm
lock graph, including transitive resolved versions, integrity, package URLs and
dependency edges. Normalize component and edge ordering, omit volatile timestamps
and random serials or derive them deterministically. Verify the graph against
the lockfile and installed production package metadata, not a hand-maintained
list. Do not silently omit unresolved or unlicensed packages. Validate output
against the chosen CycloneDX schema. Byte-for-byte SHA-256 across clean builds
is required; SBOM generation remains build-time only.

Use a documented SPDX license allowlist and explicit policy for compound
expressions. Audit high/critical vulnerabilities, including transitive production
dependencies. Fail closed on missing/malformed audit evidence, unknown license,
integrity mismatch or expired/nonmatching waiver. Waivers are advisory-specific,
package/version scoped, time-bounded and carry a human-review reason. Never
disable audits to make CI green. Dependency policy does not imply absence of
unknown vulnerabilities.

Offline store dry-run must validate the built Chrome/Firefox manifests and actual
icons, monotonic versions against an owner-supplied known submitted baseline,
current target-specific description limits, HTTPS privacy link, reviewer notes
and extracted AMO source rebuild parity. Validate dimensions by reading actual
image data; no live store calls or credentials. Record actual limit sources and
version semantics in Phase B. Fixture-level contract alone is not store approval.

Use actions/attest directly for new provenance on explicit release tags only,
subject paths for Chrome ZIP, Firefox ZIP, AMO source and CycloneDX SBOM. Scope
contents: read, id-token: write and attestations: write to the attestation job;
do not grant PR jobs write permissions. Pin reviewed action revision and verify
subject digests against the already certified deterministic artifacts. Confirm
repository eligibility for free attestations before enabling. Never create a
tag or publish during this ticket. Existing release audit must remain read-only
and green, including reproducibility, extracted-ZIP hygiene and Svelte provenance.

## Certification

The new suite contains 16 acceptance cases. The original red-first gate required all 16 to fail for the explicit
missing engine reason, not for import/type errors or unrelated exceptions. The independent workflow separates the baseline (1,425 tests at
this base, increasing after later merge-train rebases) from the new suite.
Keep every assertion; implementation must make all cases green. Permanent
browser/release checks, cleanup and exact-head revalidation precede merge.
No production changes, shared audit edits, new required permissions, tags,
or publishing in Phase A. Manual E4 is independent.

### Owner policy evidence binding

The release policy variable must include `lockfileSha256`, the lowercase SHA-256 digest of the exact reviewed `pnpm-lock.yaml`. A changed lockfile requires a fresh owner review; do not reuse a prior digest. Waivers must have an exact package/version, unique advisory/package/version tuple, documented reason and valid future UTC timestamp. No owner approval or actual waiver is supplied by this implementation.

## Automated combined verification checkpoint (2026-12-05)

Exact combined implementation HEAD `9a5c5b66657637c6e5829aabb6e7c2fc11abf859`: [Permanent CI](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47540291477), [independent verification](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47540291556), [release audit](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47540291483), [real-browser journeys](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47540291580), [Trakt Accounts](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47540291506). All five workflows passed. Prettier passed; Oxlint 0 errors / 3 existing warnings; Svelte check 0/0; 1,513/1,513 unit tests (1,497 baseline + 16 CS-110 acceptance); Chrome and Firefox production builds passed; web-ext lint 0 errors / 1 existing warning. Chromium 13/13, Firefox 10/10, Trakt 3/3. Chrome double-build SHA-256 `5feab49c3d0a5f2557ca50069c29739c9b5b0d61323e9c8ad5557825c164ac92`; Firefox double-build and AMO reviewer rebuild SHA-256 `0bf5eee5d11d2329c6a0b0b576fbff998ae7d4b194b3fe752b945a00570cd235`; AMO source archive SHA-256 `544c4fa17724aff534dfb1499f1ba3252b8fb4faa0cf26eeab7ae14619d3010d`. Release bundle audits reported zero issues. SBOM inventory generation ran in the offline release audit; deterministic SBOM, dependency policy, store dry-run and provenance contract acceptance passed in unit tests. The PR audit does not set `RELEASE_POLICY_EVIDENCE`: actual owner-bound store preflight and policy enforcement, production SBOM double-build digest certification, tag-triggered attestation and Manual E4 remain unverified release gates. No owner approval, waiver, release tag or publishing is claimed.
