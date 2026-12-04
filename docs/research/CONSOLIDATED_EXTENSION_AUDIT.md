# Consolidated extension repair specification (Parts 1–4)

Date: 2026-12-04. Baseline: [5dac6e826](https://github.com/smresponsibilities/omniscrobbler/tree/5dac6e8260f1b13fd61814134c2119a37f4bb393). Status: accepted implementation backlog, not shipped fixes. This is the authoritative repair sequence alongside [TICKETS.md](../TICKETS.md). It supersedes conflicting older implementation recommendations, not the local-first product constraints.

## Provenance and status

The owner supplied four independent external LLM source-review reports. Parts 1 and 2 examined earlier snapshots (3d791b48 and c91e0fe7 respectively); Part 3 and the 35-file Part 4 supplement examined 5dac6e826. The reviewer reports complete Part 4 inspection of content/popup (8 files), community/templates (8), catalog/permissions (4), options/UI (15). Part 3 was truncated at Stats.svelte; Part 4 closes the reported gaps, but neither the reported line counts nor exhaustive whole-repository coverage are independently certified. The two previously omitted helpers, src/core/last-read.ts and src/core/page-toast.ts, were retrieved directly during this documentation pass. Re-read their call sites and fixtures when implementing DEF-013/026/028. The duplicate-injection guard exists; popstate, hashchange, YouTube navigation, playing and loadedmetadata hooks exist. Do not reimplement these blindly. Generic SPA detection and hidden/resume behavior remain open.

PR #16 / CS-092 is merged at the baseline. [Final CI](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47216935469) passed; the implementation run recorded 725 tests in 71 files. [Red regression run](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47216101019) demonstrated 11 failures in 25 targeted tests against the old backup. Backup v2 excludes settings and credentials, imports legacy queues as inert history, deduplicates IDs, preserves newest records at the current cap and hardens CSV. DEF-001–003 are follow-up risks, not grounds to reopen the already delivered ticket. No other defect is closed by this specification.

Evidence labels: **source** = concrete reported code behavior, reproduce at the current pinned revision before modifying it; **direct** = also checked via repository retrieval in this or prior sessions; **contract** = external API/platform assertion requiring current primary-source validation; **risk** = plausible impact or release-policy concern, not a demonstrated exploit, live API failure or store rejection. Combined severity is triage priority, not measured incidence. DEF-001–003 are verified at 9012041 ([full CI](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47226972319), [Firefox 161.0 download](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47226972340)); DEF-005 and DEF-006 are verified at 8131fd8 ([storage verification](STORAGE_FOUNDATION_VERIFICATION.md)); DEF-004 has native consent proof but retains human release gates. DEF-007/008 are implemented and verified by the 809-test [security run](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47235554128); see [security notes](ENDPOINT_FEED_SECURITY.md). DEF-009–013 are implemented and verified at 1890d4c ([permanent CI](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47288706415), [regression](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47288706345), [Chromium worker termination](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47288707374)); final cleanup-head CI and merge remain required. DEF-014 and DEF-015 are verified within the PR A scope at `df0e8c4` ([permanent CI](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47293098154), [891-test independent verification](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47293098171), [behavioral red run](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47290259548)); PR #23 merged at `edcc581`. DEF-016 and DEF-017 are verified within PR B scope at `adb9ae7` ([permanent CI](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47298772486), [926-test independent verification](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47298772549), [behavioral red run](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47295267488)); PR #24 merged at `19cc7d0`. DEF-018–020 implementation and mocked contract-shape verification passed at `45d9cb2` ([CI](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47303232188), [970 tests](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47303232354), [Chromium Accounts UI](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47303232303)); MAL contract remains provisional and live provider acceptance remains unverified. PR #25 merged at `c418914`. DEF-021–023 implementation and contract-shape/browser interaction verification passed at `d704367` ([CS-096B evidence](CS-096B_PROVIDER_CONTRACTS.md)); PR #26 merged at `cbf64ce`. DEF-024–028 implementation and the authorized CS-097a behavioral regression matrix passed at `18f045e8` ([verification](CS-097A_RED_FIRST_HANDOFF.md)); post-cleanup CI and merge required. Broader catalog/site and full browser release gates remain open. E1 atomic ledger and E2 browser capture/consent verification are not certified by these storage fault-injection tests. Account-scoped receipts remain deferred. Reports use some overstated phrases such as “100% failure” and “guaranteed rejection”; those are not established by mocked tests or source inspection. Provider behavior and live browser behavior must be tested independently.

## Decisions and invariants

- Extension stays TypeScript, WXT, Svelte; no mandatory Rust/WASM, desktop or cloud account. OmniScrobbler branding retained. Desktop Go/Rust/hybrid evaluation follows E2 and frozen language-neutral contracts; see [extension-first decisions](EXTENSION_FIRST_DECISIONS.md).
- Stable random occurrence IDs generated once and persisted. UUIDv4 is the minimal default; UUIDv7 is a candidate if index locality and timestamp disclosure justify it. Keep existing IDs during migration; never derive identity from title/day or restamp on correction. Session keys include trusted tab, frame/document generation, origin and media identity; stale messages cannot overwrite a new session.
- Atomic persistence of occurrence, checkpoint and outbox before acknowledgement or network work. Separate storage.local writes and Web Locks do not make a multi-key crash-safe transaction. Move the minimal transaction substrate from E1 forward if needed for DEF-014; until then a single durable record with explicit recovery is a candidate, not an atomic multi-key guarantee.
- Single owner for mutations, short per-key RMW locks if actually supported in both extension contexts; never hold these across HTTP. Fallback for tests is not browser concurrency protection. Keep separate drain single-flight and durable delivery claims/receipts. Persist intent before sending. An accepted request with lost response is uncertain, not safe to retry blindly. Cancellation/delete prevents new sends, not already accepted remote mutations.
- Receipts must be tied to destination account, operation and revision before they suppress delivery. Legacy delivered flags lack that identity: retain historical evidence separately or preserve local authority; never automatically promote an imported flag to a current-account receipt. Imported history never automatically queues. Reconciliation requires explicit user action.
- No fabricated unit numbers or cross-provider IDs; no remote progress regression by default. Provider read-before-write reduces risk but cannot guarantee atomic remote compare-and-set. Do not infer rewatches or finished books merely from a URL, a scroll depth, or opening a catalog page.
- Network safety: only explicitly opted-in destinations, no default local/private endpoints, no secrets in logs or portable exports. A URL-string validator cannot reliably prevent DNS rebinding or redirects; enforce supported controls, reject userinfo and disallowed schemes, avoid credential-bearing redirects, bound request/response/time, and document DNS/extension API limitations. Permit intentional local integrations only after explicit informed endpoint-specific consent. Block link-local/metadata targets even in local mode. No custom cryptography. Disable unsafe community feeds until genuine verification exists. Signed metadata cannot confer browser permission.
- Store policy: review and remove questionable, obsolete or unsupported curated listings before release; neutral user-configured matching is not a content endorsement or an invitation to piracy. Do not claim a store will reject a particular domain without evidence. No expansion of site permissions or submission until appropriate data consent and actual collection/transmission categories are reviewed.
- Auth: RFC 9700 prohibits new password grants; no legacy opt-in warning is a substitute for safety. Disable unsupported legacy connection flows with migration guidance if no secure provider-supported alternative exists. OAuth public-client secrets are not confidential. Never claim successful connection without verified valid response/account. Do not silently disconnect or erase credentials on arbitrary 403.
- Raw site data and content-script messages are untrusted. Validate sender context per operation, including legitimate extension pages opened in tabs, subframe origins, bounded fields and current permission. Do not rely on caller-supplied origin or blanket sender.tab rejection. Recheck grants at processing time and revoke active sessions.

## Defect register and test-first implementation slices

All source paths are relative to the baseline. Each ID is a separate reviewable slice unless it has an explicitly shared prerequisite. Use actual public interfaces, serialized storage mocks and deterministic clocks. Reproduce before fix, keep regressions, run all CI gates after each slice. Subtickets may be split further; do not batch unrelated behavior into a single giant PR.

### Stage 1: CS-092b, portable backup follow-up

#### DEF-001 (S1, source): video progress out of range
Files: src/connectors/generic-video.ts, src/core/backup.ts, corresponding tests.
Failure: currentTime 1201 / duration 1200 gives progress above one; portable validation skips the record. Clamp finite video progress at capture; normalize narrowly bounded legacy overshoot with a documented migration rule, not arbitrary malformed values. Test end-of-media overshoot, nonfinite/negative/unknown duration and export/import without losing a valid completed occurrence.

#### DEF-002 (S1, source): imported delivery evidence discarded
Files: src/core/backup.ts, backup.test.ts, src/core/journeys.test.ts.
Failure: local pending ID also exists in an archive with a historical successful delivery marker; local-wins merge loses evidence. Preserve the evidence without modifying active queue or suppressing sends to an unrelated account. Merge only verified account-scoped receipts; legacy flags stay untrusted historical labels. Test same-account verified receipts, mismatched/unknown account, forged flag, repeated import and zero automatic writes.

#### DEF-003 (S1, source/risk): import bounds, URL identity, download lifecycle
Files: src/core/backup.ts, src/entrypoints/options/Backup.svelte and tests.
Failure: large valid archives exceed actual available storage; stripping every query parameter loses YouTube identity; immediate object URL revocation may race browser download. Cap records/input bytes before processing, estimate retained serialized bytes and handle real quota rejection without partial mutation. Keep original archive and report skipped records. CS-092b chooses a 25,000 raw record / 64 MiB archive input limit and conservative 8 MiB retained history budget; actual quota can be lower because other keys share it. Preserve only validated 11-character YouTube v values on exact youtube.com, www.youtube.com, m.youtube.com and music.youtube.com watch URLs; strip unknown query/fragment and userinfo. Other sites remain path-only until reviewed. Revoke URLs after a proven safe download lifecycle. Test oversize/no mutation, quota failure, v plus token redaction and Firefox download in a real browser.

### Stage 2: CS-093, storage/test/security foundation

#### DEF-004 (S0, direct/contract): Gecko identity and consent
Files: wxt.config.ts, release workflow, HUMAN-GATES.md.
Observed placeholder Gecko ID and suppressed data-collection warning. Verify whether an AMO listing already exists and preserve existing published identity; otherwise set owner-controlled ID. Consult current Mozilla consent taxonomy for optional external sync/LLM; do not declare none if inaccurate. Remove warning suppression, validate built manifest with web-ext lint and review reproducible source archive. Passing lint is not store approval.

#### DEF-005 (S0, direct): cross-context lost updates
Files: src/core/storage.ts, rules-editor.ts, logger.ts, src/entrypoints/options/Rules.svelte, Ai.svelte, other settings writers.
Realm-local chains cannot serialize popup/options/worker updates. Inventory all writers; use supported Web Locks across actual extension contexts or route mutations to one owner; convert raw get/set settings updates. Never hold lock over network. Test simultaneous distinct settings updates in clone-safe tests and real popup/worker contexts, including fallback and failure paths.

#### DEF-006 (S1, source): shared-reference mocks
Files: src/test/fake-storage.ts (candidate), src/core/storage.test.ts, queue/messages/confirmation/resolver tests, backend and other storage fakes.
Serialization must clone at read and write, support relevant key overloads/removal/change semantics and avoid identity assertions such as toBe(original). Audit all storage mocks rather than count only nine. Test mutation without set does not persist, stored value is unchanged after caller mutation, and full suite passes. A fake still cannot demonstrate cross-realm or browser durability.

#### DEF-007 (S0, source/risk): endpoint trust, timeout and credentials
Files: src/core/net.ts (candidate), src/backends/{webhook,kosync,neodb}.ts, src/core/resolver/llm.ts, community-connector-repository.ts, corresponding Connect.svelte forms and Ai.svelte.
Unvalidated URLs and unbounded requests risk credential leakage, private-network access and drain starvation. Centralize endpoint policy, explicit local consent, redirect restrictions, request/response limits, timeout and safe error logging. Move LLM key out of settings with idempotent migration, no logging/export; extension credential storage is not encryption at rest. Test disallowed schemes/userinfo/link-local/IPv4 and IPv6 literals, local consent, redirect and timeout; DNS/host permission limits documented. Apply the policy to Test and Save as well as production calls.

#### DEF-008 (S0, direct): community connector authenticity
Files: src/core/community-connector-repository.ts, community-connector.ts, src/connectors/index.ts, src/entrypoints/options/Sites.svelte and tests.
computeSignature hashes only secretKey:connectorId using a non-cryptographic 53-bit digest and a public default key. The definition payload is not authenticated. Disable remote feed fetch/use including previously cached untrusted entries as the immediate safe option; re-enable only with versioned canonical full-payload asymmetric signatures, pinned/explicitly trusted keys, key rotation/revocation, bounded schema and selectors, domain validation and separate permissions. Reject unknown/tampered fields, invalid selector/match, unsigned legacy data and replay as appropriate. Test changing kind, matches, titleSelector, videoSelector or extra invalidates authenticity and cannot grant access. No invented signing key.

### Stage 3: CS-094, queue, scheduler and deletion

**Status:** DEF-009 through DEF-013 verified within the CS-094 scope; see [queue verification notes](QUEUE_DELIVERY_INVARIANTS.md). Account identity, ACID storage and real content-script toast/Cancel verification are explicitly deferred, not certified by this probe.

#### DEF-009 (S0, source): partial success not persisted
Files: src/core/queue.ts, queue.test.ts, journeys.test.ts.
A prior failed B plus successful A mutates original object and misses the dirty branch. Persist each result to durable queue/history state without overwriting newer concurrent updates. Test clone-safe A success/B terminal failure followed by another drain; exactly one A send and persisted A result.

#### DEF-010 (S0, source): overlapping drains
Files: src/core/queue.ts, drain-scheduler.ts, background.ts.
Alarm, online, manual and undo triggers overlap. Use one drain owner/single-flight, short atomic claims, structured redacted error reporting, durable intent and explicit uncertain-outcome handling. Test overlapping calls, worker restart and remote response loss; no duplicate in controlled deterministic cases. Do not promise global exactly-once.

#### DEF-011 (S0, source/contract): generic 403 disconnect
Files: src/core/queue.ts, backend HTTP error definitions, hardcover.ts, webhook.ts.
Distinguish verified authentication failure from forbidden, throttled and WAF responses. Preserve settings/tokens on generic 403; classify provider-specific throttling after verifying docs. Test 403 retains config, 401 refresh/auth handling follows adapter policy, Retry-After is bounded and respected.

#### DEF-012 (S0, source): zombie events and shared backoff
Files: src/core/queue.ts, src/types.ts, tests.
Terminal failure with no supporting connected backend can strand queued events; explicit retry preserves failed slots; shared clocks stall unrelated destinations. Snapshot target account/capability, settle failed/needs-auth/unsupported visibly, reset only explicitly retried failed states, preserve confirmed successes, isolate retry clocks and counters. Refuse unresolved or void replay unless explicit supported workflow. Test sole auth failure, reconnect, retry without resending successful A, independent 429 schedules and no-target states.

#### DEF-013 (S1, source): undo/cancel/delete races
Files: src/core/queue.ts, history.ts, src/entrypoints/background.ts, src/core/page-toast.ts, relevant UI/tests.
Apply undo deadline before event becomes deliverable. Recheck live cancellation/deletion before each claim/send, never resurrect removed rows, preserve actual in-flight results and report uncertain outcomes. Delete pending jobs and record tombstone atomically where possible; no implicit remote deletion. Durable alarm scheduling plus fast-path timer, verify min interval/worker limits. Align page toast countdown with actual persisted deadline (currently fixed 15s). Test cancel while A succeeds prevents B, cancel/late receipt remains visible, delete prevents pending send, worker dies during undo, no stale snapshot overwrites.

### Stage 4: CS-095, capture, resolver, permissions and privacy

#### DEF-014 (S0, direct/source): session collisions, false completion and capture loss
Files: src/core/id.ts, tracker.ts, messages.ts, background.ts, src/types.ts, tracker/journey tests.
Same-day title digest collapses repeats, single global session displaces tabs, and completion is persisted before resolver network/history. Stable per-occurrence ID, trusted tab/frame/document generation and media identity; bounded session cleanup without losing recoverable work. Track observed playback intervals/elapsed dwell, not seek-to-end or chapter navigation alone. Atomic occurrence/checkpoint/outbox before acknowledgement; pending-resolution recovery must distinguish unconfirmed, imported/inert and actual unfinished work. Test two tabs/frames, repeat, out-of-order and navigation, 2s chapter skip, hidden dwell, scrub, kill before/after commit and during resolver.

#### DEF-015 (S0, source): resolver starvation, cache/alias and confirmation
Files: src/core/resolver/{index,score,clean,llm}.ts, confirmation.ts, history.ts, tests.
Search only first backend, stale cache shadows user intent, no kind/TTL/size bound; current episode compared with total count; wrong year masked; title rules strip Sword Art Online, Read or Die, anime season; LLM extracts arbitrary digits; confirmation loses resolved IDs and blindly enqueues. Resolve each required destination independently, never merge different works simply to fill IDs; low confidence becomes per-destination review. Scoped not-media and explicit alias precede versioned kind-aware cache; bounded TTL/LRU candidates (30d/1000 subject to measurement), invalidate when rules/connections/aliases change. Preserve unit/season identity and synonyms as evidence, use strict JSON index validation, persist confirmation and dedupe. Test dual service mappings, empty first search, ambiguous/conflicting candidates, cache invalidation, legitimate titles and double-confirm.

**PR A verification:** See [capture and resolver verification](CAPTURE_RESOLVER_VERIFICATION.md) for exact-head evidence and explicit remaining limitations.

#### DEF-016 (S1, source/contract): sender and permission boundary
Files: src/entrypoints/background.ts, src/core/site-registration.ts, site-toggle.ts, popup/App.svelte, options/Sites.svelte.
Validate message sender per operation and runtime schema with finite/ranged values. Origin/frame/document and current explicit grant must agree. Separate registered-site intent from granted origins (including OAuth/API hosts); no blanket wildcard auto-injection. Normalize match patterns/ports according to browser rules, narrow custom sites, serialize reconciliation, handle onRemoved/onAdded, revoke sessions and reject late heartbeats, align script paths. Test forged messages, subframes, trusted UI in tab, wildcard permission, localhost port, revocation and concurrent startup in actual browsers. No broad host grants just to pass tests.

#### DEF-017 (S1, source): regex, settings, blocklist and logging
Files: src/core/rules-editor.ts, blocklist.ts, logger.ts, tracker.ts, src/entrypoints/options/Rules.svelte, Ai.svelte, src/connectors/index.ts.
Arbitrary synchronous regex can freeze UI/worker; preview differs from effective rules; nonfinite thresholds accepted; path/port blocking incorrect; logger may fail in content scripts and expose query tokens. Restrict regex syntax/length and input size or use a bounded safe engine; nested-quantifier heuristic alone is not proof against ReDoS. Use effective rules, finite validation, invalidate cache, DEF-005 settings updates. Preserve domain/path/port semantics and check resolved titles before delivery. Redact logs by allowlist and serialize writes; keep session storage trusted, route bounded debug events through validated worker or skip. Test pathological pattern, finite thresholds, concurrent settings, path/port rules, resolved blocklist, no credentials/query secrets, content-script behavior.

**PR B verification:** See [permission and privacy verification](PERMISSION_PRIVACY_VERIFICATION.md) for exact-head evidence, limitations and the CS-096 handoff.

### Stage 5: CS-096, provider contracts and account UI

All provider claims below are reviewer-reported contract leads, not live-verification results of this repository session. Read current official specs, record dates/schema samples and unsupported operations, then add exact request/response/error contract tests before touching production. Live tests only with authorized test accounts; never user production credentials or unsolicited remote writes.

#### DEF-018 (S0, source/contract): Simkl
Files: src/backends/simkl.ts, simkl.test.ts.
Missing Bearer on history mutation, anime sent as movies, refresh expiry and browser headers. Verify current AUTH V2 endpoints/scopes/retirement of V1, token rotation, search q vs query, anime/episode timestamp structure; do not copy uncertain scope names blindly. Test exact authorization, anime/TV/movie payloads, refresh, 429, headers and error responses.

#### DEF-019 (S0, source/contract): MyAnimeList
Files: src/backends/mal.ts, mal.test.ts.
Reported OAuth/API host/path, form encoding and node response shape mismatch; expired token excluded before refresh, percentage fabricated as unit number. Verify v1/oauth2 and api.myanimelist.net/v2, actual PKCE requirement, list-status method/encoding, node mapping and remote high-water behavior. Test actual request shapes, refresh rotation, remote-newer progress and unknown unit hold.

#### DEF-020 (S0, source/contract): Trakt and device-code UI
Files: src/backends/trakt.ts, trakt.test.ts, src/entrypoints/options/Accounts.svelte.
Reported show ID placed in episode IDs, live scrobble endpoint loses original time, refresh expiry omitted, expired connection filtered, UI omits onUserCode. Verify history endpoint and nested unit IDs/watched_at, refresh timestamps, device polling limits. Show code/verification URL, cancel/timeout/error feedback. Test movie/episode offline payload, expiry refresh, 429/polling and usable device-code flow.

**PR A evidence:** [CS-096A provider contracts](CS-096A_PROVIDER_CONTRACTS.md) records exact-head red/green evidence, provisional MAL source status, actual Chromium device-code interactions with mocked transport, and live-provider release gates.

**PR B evidence:** [CS-096B provider contracts](CS-096B_PROVIDER_CONTRACTS.md) records red-first and green-head evidence, explicit fixture migrations, 1,021 passing tests and 11 passing actual Chromium interaction scenarios with fake transports. DEF-021–023 are complete in implementation scope; authenticated provider acceptance remains a release gate.

#### DEF-021 (S0, source/contract): Hardcover
Files: src/backends/hardcover.ts, hardcover.test.ts, src/entrypoints/options/HardcoverConnect.svelte.
Reported disabled _ilike, invalid mutation args, 403 burst handling, new OAuth/PAT policy and reread status regression. Verify current GraphQL schema/search, mutation/response and permitted auth with official docs. Check actual account response and remote status; don't regress Read to Currently Reading automatically. Test schema fixtures, null me, throttling, re-read and auth migration.

#### DEF-022 (S0, source/contract): remaining five adapters and inline forms
Files: src/backends/{kitsu,neodb,anilist,kosync,webhook}.ts, matching tests, src/entrypoints/options/{KitsuConnect,NeoDBConnect,KOSyncConnect,WebhookConnect}.svelte, app.config.ts.
- Kitsu: distinguish media ID and library-entry ID, verify user lookup/create/update/refresh and remote progress. Do not retain password grant by default; if no supported secure authorization, disable connection, retain local history. Validate token shape/expiry.
- NeoDB: verify shelf endpoint/UUID and progress semantics; normalize endpoint, state and provider-supported redirect/PKCE; no unsafe OOB workaround or opener. Apply DEF-007.
- AniList: local high-water mark already exists; account-scope/clear on disconnect, verify remote progress, preserve legitimate rewatches, never fabricate progress*100 episode count. Verify supported OAuth alternatives.
- KOSync: document digest mapping to actual KOReader file, not title; verify protocol Accept/auth and password/digest semantics (do not hash twice or assume raw password is required). Reject all unsuccessful connect responses, compare remote progress and distinguish user-directed rewind; timeout and 429.
- Webhook: inject fetch for tests, canonicalize header names, safe versioned minimized payload, timeout and endpoint policy; idempotency key only meaningful if receiver honors it. Test and Save must obey same rules, truthful success UI, secret input and redaction.
- Config: reject REPLACE_ME flows before network, do not publish private client secrets. Test each adapter and form independently, including auth errors, payloads, response validation, account switching and safe failure.

#### DEF-023 (S1, source): account errors erased/misattributed
Files: src/entrypoints/options/Accounts.svelte, src/core/account-state.ts and tests.
Refresh after connect wipes transient error, stale rows ignore storage changes, previous success hides new failures; event-wide error misattributed. Preserve connect error independently, subscribe/unsubscribe, close successful form, per-destination error/timestamp/account identity. Test error after prior success, failed connect survives refresh and account changes reflected.

### Stage 6: CS-097a, connectors, content lifecycle and UI

**Implementation evidence:** [CS-097a verification](CS-097A_RED_FIRST_HANDOFF.md) records the clean red-first gate, fixture migrations, 1,087 passing unit tests, UTC/New York/Kolkata calendar parity, and nine passing built Chromium UI scenarios. DEF-024–028 are addressed in the authorized regression scope, not certified across every live site or provider. The original audit descriptions below are retained for traceability; remaining catalog policy review, site-specific validation and true browser lifecycle journeys are explicit release gates.

#### DEF-024 (S0, source/risk): catalog and dynamic connector
Files: src/connectors/dynamic.ts, index.ts, src/core/site-catalog.ts, options/Sites.svelte and tests.
Reviewer reports questionable piracy/adult/torrent/dead listings, overbroad Plex/Amazon grants, full outerHTML serialization and reading sites routed as movie/progress zero. Remove questionable/dead curated entries following evidence and release policy; do not remove legitimate reading sites merely to avoid dynamic misrouting. DOM-scoped reads, safe prioritized path-specific routing, bounded compiled match cache, explicit local server opt-in and narrower allowed hosts. Catalog tiers: live verified with date/version, fixture-tested, experimental, generic fallback. Test no full-page serialization, reading routes, precise permissions and approved catalog review. No promise of store acceptance.

#### DEF-025 (S0, source/contract): metadata and reading evidence
Files: src/connectors/{generic-video,generic-reading,madara,dooplay,psyplay,ao3,royal-road,webtoons,toonily,youtube,book-template}.ts, streaming wrappers, src/core/{book-templates,cms-templates}.ts and tests.
Handle JSON-LD type arrays, preserve Crunchyroll anime kind, avoid inaccessible page globals in isolated world; use minimal DOM evidence or explicitly reviewed bridge. Repair CMS progress, remove dead-path tests, duplicate template and unsafe broad match; validate community selectors and videoSelector. Guard reader paths, UUID/database IDs, short/loading/catalog/review pages, stale SPA metadata and author arrays. YouTube shorts/tutorial/music not automatically movie; strip notification prefix, keep unknown classification until evidence. Require observed dwell/coverage as in DEF-014. Test real read functions with deterministic DOM fixtures, MangaDex UUID, actual chapter number, AO3/RR/Webtoons non-reader pages, short page, array author/type, anime TVEpisode and season.

#### DEF-026 (S1, direct/source): content lifecycle and last-read
Files: src/entrypoints/scrobbler.content.ts, src/core/last-read.ts, site-toggle.ts, associated tests.
Five-minute hidden stop removes all listeners while guard remains true; hidden reading accumulates dwell; invalidated context catch, cancelledKeys lifetime, async community load and origin-pattern stamp mismatch. Preserve existing double-injection guard, pause/resume on visibility, retain legitimate background music/video only with evidence, hidden reading no dwell, stop/release on permanent invalidation. Track per-occurrence cancellation; do not permanently suppress rewatch/navigation. Match last-read stamps to registered approved pattern, bound stale timestamps and avoid full-store read where possible. Existing SPA hooks retained; test generic URL-change detection, six-minute hidden resume, no hidden reading, invalidation cleanup, no duplicate timer, last-read wildcard/port and revoked grant.

#### DEF-027 (S0, source): statistics date arithmetic and status
Files: src/entrypoints/options/stats.ts, Stats.svelte, Stats.test.ts.
Month-end rollover can duplicate keyed months; local/UTC week mix misbuckets IST; cancelled/unconfirmed events inflate totals. Pick explicit calendar convention (UTC baseline candidate, or consistently local with labels); normalize month day before offset; fixed deterministic clock and filter by consumption evidence, not merely remote status. Local completed unsent records count, cancelled/unconfirmed do not unless separate labeled totals. Test March 31, leap-year/month boundaries, UTC and Asia/Kolkata, unique keys, canceled/confirmed/pending cases in rendered UI.

#### DEF-028 (S1, source): popup, confirmation and history UI
Files: src/entrypoints/popup/{App,Confirm,PopupView}.svelte, src/entrypoints/options/History.svelte, src/ui/{format,connector-groups}.ts and tests.
Future retry shows just now, Confirm uses raw title/first searcher/no-resolution adapters and busy never clears, session step edits unrelated old event, empty number becomes zero, first-run hides track button, brand labels wrong. Use shared resolver and explicit confirmation ID, reset busy in finally, live state and safe sync scheduling; only exact occurrence correction, never rewrite old history from live step; undefined optional input, preserve failure status; first-run tracking affordance and labels. Test future countdown, error/retry, two same-title sessions on different days, blank numeric edits, first-run grant and correct status/brand. Include page toast/undo agreement (DEF-013).

## Phase gates and implementation order

1. CS-092b (DEF-001–003). Retain the already merged v2 contract and test prior backup compatibility.
2. CS-093 (DEF-004–008). Immediate containment for unsafe feeds/endpoints; serialize storage and correct fakes. Split manifest/security/locking/test changes into narrow patches.
3. CS-094 (DEF-009–013). Queue state machine, auth classification, cancel/delete/undo, per-account receipt/intent. Use cloned tests from stage 2.
4. CS-095 (DEF-014–017). Identity, per-session state, durable capture, resolver, permissions, rules/logs. Introduce minimal E1 transaction substrate here if required by crash invariant. Do not claim crash safety from a startup sweep alone.
5. CS-096 (DEF-018–023). Individual adapter and account-UI contract tests, then authorized live verification. Endpoint policy and queue error handling precede network changes.
6. CS-097a (DEF-024–028). Curated catalog/privacy, connector and content lifecycle, stats/UI; live representative verification is a release gate, not a catalog count.
7. E1 / CS-098 (ledger): IndexedDB normalized works/units/occurrences/revisions/sessions/outbox/receipts, transaction completion, strict durability where supported, rollback-safe migration, keyset pagination, quota defense, remove history cap, streaming portable archives. Measure 10k/100k/1m; 100k page p95 <80 ms is a target, not benchmark. Preserve IDs and old data until validated.
   - Verified partial at `369cd979`: actual authority cutover and 9/9 Chromium scenarios, genuine loopback quota rejection and rollback, isolated worker migration recovery and native indexed p95 of 4.1 ms at 1m rows. See [ledger evidence](CS-098_LEDGER_CONTRACT.md). Large-history stats/archive streaming, legacy snapshot cleanup and extension-worker interruption during migration remain open; no E1 completion or merge certification.
8. E2 / CS-097b (browser verification): establish minimal Chromium/Firefox harness early in E0 where necessary for cross-context/permission tests; finish full real-browser journey after E1. Playwright bundled Chromium persistent context with actual MV3 build, dynamic ID, local deterministic video/reader fixture, worker restart via verified CDP mechanism. Firefox independently via web-ext/geckodriver/BiDi-supported runner. Source package and manifest lint, dated live top-site verification. Do not rely on Playwright Firefox extension loading or assume exact CDP command stops target worker.
9. E3: provider capability matrix, read-only migration preview, explicit resumable projection and uncertainty reconciliation. E4: manual entry, library/stats, courses and graph, safe Markdown/CSL-JSON export, release. D0: Go/Rust/hybrid standalone capture spike only after E2 and frozen shared schemas/fixtures; no extension runtime rewrite.

## Release-blocking criteria

- All S0 IDs (004, 005, 007, 008, 009, 010, 011, 012, 014, 015, 018, 019, 020, 021, 022, 024, 025, 027) closed or explicitly mitigated by disabling the affected feature with tests; no open unmitigated security/data-loss risk. S1/S2 follow-ups require documented disposition, no silent deferral.
- Reproduce red before green; lint, type checks, full Vitest and both builds pass for exact head. Use serialized fakes, contract fixtures grounded in docs, real browser tests. Record source commit, logs, platform versions and limits. Do not count mocked responses as real API evidence.
- Zero lost acknowledged local records in executed forced worker-kill scenarios. Zero duplicate sends in controlled concurrency, import and provider-idempotent/reconcilable tests. Opaque remote outcomes held uncertain; no universal exactly-once guarantee. Explicit cancel/undo/delete and archive import cannot launch unintended remote writes.
- Review actual extension manifest, gecko ID and Mozilla consent, web-ext lint, reproducible AMO source archive, no broad default or automatic host injection, no questionable curated entries after policy review, endpoint validation/timeouts on all sinks, credentials excluded from logs/portable archives, unsafe feed disabled or authenticated. Store submission requires owner approval and platform review.
- Every advertised verified backend has dated authorized connect/refresh/search/deliver/readback trace or clearly documented not applicable step; unsupported features are visible, no production account mutation in CI. Actual live site tests distinguish verified from generic/fixture-only.
- Fresh profile Chromium and Firefox: deny/grant, watch/read, tab/frame/SPA and hidden resume, crash/recover, undo/cancel, backup/restore inert, revoke and confirm zero tracking afterward. Report limitations, not fictitious success.

## Source references for implementation

The following URLs are retained from the external reports and prior dossier as primary-source starting points. The reviewer describes its checks as December 2026; this documentation commit does not independently verify every current endpoint, policy, scope or deadline. Each adapter ticket must record retrieved schema/date and live trace before claiming compliance.

- [Simkl endpoint index](https://api.simkl.org/all-endpoints): verify V2 OAuth, scopes, V1 retirement, history/anime, search query and CORS.
- [Trakt developer portal](https://developer.trakt.tv/) and [historical sync reference](https://trakt.docs.apiary.io/reference/sync): verify current history and device OAuth semantics.
- [MAL API v2](https://myanimelist.net/apiconfig/references/api/v2): verify hosts, token/list encoding and response schema.
- [AniList API](https://docs.anilist.co/): verify GraphQL progress, auth and rate limits.
- [Kitsu reference](https://kitsu.docs.apiary.io/): verify current libraryEntries and supported OAuth; legacy Apiary may be stale.
- [NeoDB API](https://neodb.net/api/): verify shelf endpoint, UUID and OAuth per instance.
- [Hardcover API](https://docs.hardcover.app/): verify current schema, auth policy and throttling, not assumed dates.
- [KOReader sync server](https://github.com/koreader/koreader-sync-server): pin server/client revisions and document mapping, headers, auth and conflict semantics.
- [Mozilla data consent](https://extensionworkshop.com/documentation/develop/firefox-builtin-data-consent/), [AMO policies](https://extensionworkshop.com/documentation/publish/add-on-policies/), [Chrome Web Store policies](https://developer.chrome.com/docs/webstore/program-policies/): verify current rules before submitting.
- [Chrome service worker lifecycle](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle), [message passing](https://developer.chrome.com/docs/extensions/develop/concepts/messaging), [content scripts](https://developer.chrome.com/docs/extensions/develop/concepts/content-scripts), [permissions](https://developer.chrome.com/docs/extensions/reference/api/permissions), [MDN Web Locks](https://developer.mozilla.org/en-US/docs/Web/API/Web_Locks_API), [IndexedDB transactions](https://developer.mozilla.org/en-US/docs/Web/API/IDBDatabase/transaction): verify actual extension context support and failure behavior.
- [Playwright extension testing](https://playwright.dev/docs/chrome-extensions), [WebdriverIO extensions](https://webdriver.io/docs/platforms/apps-and-extensions), [Mozilla source code submission](https://extensionworkshop.com/documentation/publish/source-code-submission/).
- [RFC 7636 PKCE](https://www.rfc-editor.org/rfc/rfc7636.html), [RFC 9700 OAuth security](https://www.rfc-editor.org/rfc/rfc9700.html), [RFC 9562 UUIDs](https://www.rfc-editor.org/rfc/rfc9562.html), [RFC 8785 JSON canonicalization](https://www.rfc-editor.org/rfc/rfc8785.html), [Web Crypto](https://developer.mozilla.org/en-US/docs/Web/API/Web_Crypto_API).
- [Existing research dossier](EVIDENCE_DOSSIER.md), [cross-platform contracts](CROSS_PLATFORM_CONTRACTS.md), [desktop verification matrix](DESKTOP_VERIFICATION_MATRIX.md).

## Execution handoff

PR #22 merged at b7fa150, PR #23 at edcc581 and PR #24 at 19cc7d0. PR #25 merged at c418914. PR #26 merged at cbf64ce. CS-097a implementation verified at 18f045e8; complete post-cleanup CI and squash merge before E1/E2, retaining DEF-004 human release gates and the limitations in CS-097A_RED_FIRST_HANDOFF.md. DEF-008 uses disable-first containment until an authenticated feed pipeline exists. For each subsequent ID, inspect latest master and open PRs, read complete touched files and existing tests, reproduce against baseline, verify dependencies and provider evidence, implement minimal safe behavior, verify exact-head CI, record actual outcomes, then close only that ID. Leave a blocker with a concrete trigger and pivot to an independent authorized slice if necessary. Never mark a ticket closed solely because a report was written or a mocked test passes. No further broad audit rounds required; targeted evidence and real tests remain required.
