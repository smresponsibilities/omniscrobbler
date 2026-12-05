# CS-110: SLSA build provenance, CycloneDX SBOM, and CWS/AMO dry-run gate

Status: red-first only. Base: `9d73b71dcc2982826168295096d3e5c3e532ceb3`.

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

The new suite contains 16 acceptance cases. All must fail for the explicit
missing engine reason on this draft, not for import/type errors or unrelated
exceptions. The independent workflow separates the baseline (1,425 tests at
this base, increasing after later merge-train rebases) from the new suite.
Keep every assertion; implementation must make all cases green. Permanent
browser/release checks, cleanup and exact-head revalidation precede merge.
No production changes, shared audit edits, new required permissions, tags,
or publishing in Phase A. Manual E4 is independent.

### Owner policy evidence binding

The release policy variable must include `lockfileSha256`, the lowercase SHA-256 digest of the exact reviewed `pnpm-lock.yaml`. A changed lockfile requires a fresh owner review; do not reuse a prior digest. Waivers must have an exact package/version, unique advisory/package/version tuple, documented reason and valid future UTC timestamp. No owner approval or actual waiver is supplied by this implementation.
