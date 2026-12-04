# CS-093 endpoint policy and community feed containment

PR [#21](https://github.com/smresponsibilities/omniscrobbler/pull/21), baseline b331ba68. Test-first [red run](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47234687279) reproduced 11 failures plus a missing net module. [Initial green CI](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47235451743) passed all standard gates with 802 tests. [Expanded regression run](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47235554128) passed 809 tests in 75 files and zero type errors/warnings after formatting.

## Endpoint policy

- Parse URLs through WHATWG URL before classifying literal addresses, including decimal/octal/hex IPv4, mapped IPv6, trailing-dot localhost, CGNAT and ULA. Reject non-HTTP(S), embedded credentials, fragments, unspecified/zero, link-local and multicast addresses. Local HTTP is allowed only for explicitly opted-in loopback/private/CGNAT/ULA endpoints; public HTTP is rejected even with opt-in. API bases cannot contain queries; webhook URLs may retain a user-configured query. NeoDB uses public HTTPS only in this slice.
- Webhook, KOSync and AI have explicit local-network controls. Legacy unsafe configurations do not acquire opt-in automatically. Existing local servers need an explicit settings save. HTTPS hostname validation cannot establish the resolved address or prevent DNS rebinding. No new host permissions are requested by the validator. Host-grant/site-registration separation remains DEF-016.
- The adapter request paths and setup/test forms validate before transmission. Fetches reject redirects, omit ambient cookies, retain explicit auth headers, and abort on timeout (15 s generally, 8 s for AI). JSON consumers retain the deadline through body parsing. These are request controls, not a DNS sandbox, body-size limit, proof of server identity beyond TLS, or guarantee of cancellation after remote commit. NeoDB interactive authorization navigation is not a fetch and cannot be constrained by fetch redirect mode.
- A timeout may mean a remote mutation committed. The existing queue may retry unknown outcomes; durable inflight/uncertain handling remains a release-blocking CS-094 task. No live adapter API shapes, OAuth migration, KOSync protocol or webhook payload changes are certified here.

## Credential migration

AI settings no longer include apiKey. The dedicated local key credentials:llm contains the secret and its endpoint binding; this is separation, not encryption. A distinct configuration lock serializes cooperating load/save operations. Migration copies before removing the legacy key, and a restarted migration preserves an existing dedicated credential. An endpoint mismatch never returns the other endpoint's key. An explicit clear uses an empty marker before stripping the legacy copy, then removes the marker. These staged operations are not ACID; an interrupted save may need user re-entry or resave. Backup imports ignore credential keys and portable export excludes them. Tests cover invalid saves, stale legacy settings, mismatched endpoint, and the backup boundary. No real key or live account used.

## Community feeds

Remove the hardcoded digest/signing implementation. Signature verification fails closed, refresh/fetch/save refuse non-null remote feeds without network or persistence, and the shipped registry selects only built-in connectors. Cached communityRepo data is purged by background startup, install and startup events; a failed purge cannot reactivate the definitions because the registry no longer reads them. Content scripts no longer load repositories. The options form is replaced by a disabled notice. Tests seed legacy cache and reject a previously accepted signature. Restore only after a separately reviewed asymmetric full-payload signing pipeline and schema validation. Local built-in template logic remains unchanged.

## Boundaries

This closes the CS-093 implementation scope, not the complete release security audit. Native browser lock and consent probes are recorded separately. Browser-level endpoint/form smoke tests, exact AMO ID confirmation and privacy review, real provider contracts, site permissions, queue uncertainty, and ledger transactions remain outstanding. Temporary formatter verification workflow removed from shipping diff.
