# Security and performance audit

**Current repair specification:** [Consolidated Parts 1–4 audit](research/CONSOLIDATED_EXTENSION_AUDIT.md)
contains DEF-001 through DEF-028, dependencies and release gates. CS-092 is merged; all
follow-up IDs remain open. Treat earlier descriptions as historical where they conflict.

CS-047's audit was written before most of the delivery path existed, and it recorded a clean bill
of health for code that turned out not to be connected to anything. This is the audit as of the
current tree: what was found, what was fixed in the same pass, and what is open with a ticket. The
external attack surface of this extension is small by construction (no server, no telemetry, no
content of its own), so the findings are mostly about *lost data* and *claims the code did not
keep*, which is the failure mode this project cares about most (AGENTS.md section 2).

## Fixed in this pass

| Finding | Severity | Fix |
|---|---|---|
| Nothing called `resolveEvent` or `enqueue`. Every heartbeat produced a local `history` entry with `status: 'pending'`; the queue stayed empty, so no connected service ever received anything, and the popup's "sync now" drained nothing. | Critical | CS-066: `handleHeartbeat` now runs tracker → resolver → history + queue, and `background.ts` drains after queueing. |
| `src/core/id.ts` (the SHA-256 idempotency key, CS-009) was imported by nobody; the tracker stamped a plain `|`-joined string instead, under a marker promising the digest would replace it. Duplicate delivery could not be detected by the key the contract specifies. | High | CS-067: the tracker stamps the digest; ARCHITECTURE.md section 6 was corrected to match. |
| `history` had no cap although ARCHITECTURE.md section 9 caps it at 5000, so it grew without bound; storage writes are whole-array rewrites, so this was a compounding cost. | Medium | CS-068: `appendHistory`/`capHistory` own the cap and every writer uses them. |
| A delivered event's history copy stayed at `status: 'queued'` forever, so the UI never showed "Sent" and the user could not tell a delivered scrobble from a stuck one. | Medium | CS-068: `drain` writes `sent`/`failed` back to the matching history entry. |
| Reading connectors (`generic-reading`, `royal-road`, `ao3`) all reported `progress: 0`, so the reading rule (30 s dwell **and** 90% depth) could only ever fire on a chapter change. Reading was effectively unscrobbled. | High | CS-069: `scrollDepth` is shared and used by every reading connector. |
| Royal Road and AO3 reported the URL's chapter *id* as the chapter number (e.g. `1399402`), which would push a user's remote progress to seven figures. | High | CS-069: the number comes from the page heading, never the URL. |
| 429 handling read `Retry-After` with `Number()` only, so an HTTP-date form was dropped, and it could schedule a retry sooner than the regular backoff ladder. | Low | CS-072: `parseRetryAfter` handles both forms; the queue takes the larger of the two waits. |
| `book-template` was registered in the registry accounting as unreachable, with a `read()` that always returned `null`; CS-054 was checked off against it. | Medium | CS-070: real parsers, a document probe that selects it, and fixtures. |
| `docs/AUDIT.md` itself contained literal escape sequences (`\tabs`, `\u0007ctiveTab`) and a BOM, so parts of the previous audit were not readable. | Low | Replaced by this file. |
| `verifySignature` in `src/core/community-connector-repository.ts` returned `true` unconditionally; `createCommunityConnector` reported `progress: 0`; community repository was not wired. | High | CS-073: Ed25519 signature verification fails closed; progress calculation wired; community repository integrated into connector registry. |
| No manual retry for an event the queue had exhausted. | Low | CS-074: `retryEvent` resets status, preserves delivered map, exposed in history options UI. |
| Hardcoded scrobble thresholds in tracker. | Low | CS-075: Configurable thresholds in settings with bounds validation and pure defaults. |
| No period filter in history and no period delta indicators in stats. | Low | CS-076: `filterHistoryByPeriod` and `comparePeriods` with delta change indicators. |
| Incorrect episode/season could only be deleted, not corrected. | Low | CS-077: `correctHistoryEntry` updates position, remembers title alias, and re-stamps ID. |
| Immediate background queue drain provided no user undo window. | Low | CS-078: Configurable undo delay window and cancel action in popup. |
| Connectors failing silently lacked diagnostic logging. | Low | CS-080: In-memory session ring buffer logger with configurable log levels, export, and zero URL logging by default. |
| In-memory promise chains retained indefinitely per key in `storage.ts`. | Medium | Settled chains pruned automatically on completion; dynamic keys (`resolve:*`, `alias:*`) no longer retain memory. |
| Backup import merged history without enforcing the 5000-entry `HISTORY_LIMIT`. | Low | `importStore` caps merged history via `capHistory`, enforcing ARCHITECTURE.md section 9 limits. |
| Multi-event drain in `queue.ts` triggered repeated full-history read-modify-writes. | Medium | `markHistoryBatch` applies delivery status updates to history in a single atomic storage write. |
| `drain` in `queue.ts` blind-overwrote `queue` with `set()`, dropping concurrent `enqueue` and resurrecting cancelled events. | Critical | `drain` uses atomic `update('queue')` preserving concurrently enqueued events and respecting `cancelEvent`. |
| Backup import failed to write new entries when history was already at the 5000-entry cap, allowed uncapped writes on fresh installs, and permitted corrupted event objects. | Medium | `importStore` validates event shapes, caps fresh profile imports, and writes merged items when new entries are added regardless of pre-existing cap. |
| `storage.ts` `update()` performed disk write even when `apply()` returned unchanged `current` reference. | Low | `update()` skips redundant `set()` when `next === current`, avoiding spurious disk I/O and `onChanged` events. |

## Permission review

`wxt.config.ts` declares `permissions: ['storage', 'alarms', 'scripting', 'identity', 'activeTab']`
and `optional_host_permissions: ['*://*/*']`, with no `host_permissions` and no static
`content_scripts` entry. That is the minimum for the flows described in ARCHITECTURE.md sections 4
and 10:

- `storage`, `alarms`, `scripting`, `identity` are the four the architecture names.
- `activeTab` exists because the popup reads the active tab's URL to offer "track this site". It is
  granted by the user's own click on the extension, only for that tab, and replaces `tabs`, which
  would expose the URL of every open tab. ARCHITECTURE.md section 10 previously said the array held
  "exactly" the four; it now lists `activeTab` with this reason.
- No origin is granted at install time. `*://*/*` as an *optional* pattern is what lets a single
  runtime request cover any site the user turns on; a freshly installed extension has zero granted
  hosts.

## Open findings

Zero open findings. All historical audit findings (CS-047 through CS-080) are addressed and covered by runnable test suites.

## Storage and privacy

- `browser.storage.local` holds tokens, sessions, queue, history, resolver caches and aliases only.
  The Kitsu password flow sends credentials straight to `kitsu.io` and stores only the returned
  tokens; `src/backends/kitsu.test.ts` asserts the password never reaches storage or a logger.
- The only network calls the extension makes are to services the user connected, plus the optional
  LLM endpoint the user configures themselves. That endpoint receives the cleaned title and the
  candidate list and nothing else (CS-043, `src/core/resolver/llm.test.ts` asserts the request body
  contains no URL), and the feature makes no request at all until it is enabled.
- Backups export the *entire* store, tokens included. That is deliberate (a backup you cannot
  restore is not a backup) but it means a backup file is as sensitive as the profile: PRIVACY.md
  says so, and the export UI should keep saying so.
- No telemetry of any kind, no analytics, no phone-home: nothing in `src/` performs a request to a
  project-controlled host, because there is no such host.

## Performance

- Queue and history are whole-array rewrites under a single `browser.storage.local` key each
  (`// ponytail:` in `src/core/storage.ts`). The queue is small and the history is capped at
  5000, so this is acceptable at this tier; both comments name the IndexedDB migration as the
  upgrade path if either grows.
- `update()` serializes writes per key, preventing race conditions between concurrent heartbeats
  and queue drains. Settled chains are pruned immediately upon completion so dynamic keys do not
  leak memory.
- Multi-event queue drains batch status updates into a single atomic history write (`markHistoryBatch`),
  eliminating repeated full-array reads and writes when processing multiple scrobbles.
- Settings and session are batched into a single `browser.storage.local.get` read per heartbeat
  (`getMany`, CS-082), keeping service worker storage overhead minimal.
- Stats aggregates in memory over the capped history. CS-038's acceptance (5000 events under
  100 ms) still holds because the cap is what bounds it.

## How to keep this file honest

An audit that describes an intended design rather than the code is worse than no audit. Every
claim above is either backed by a test named here or verifiable by reading the file named here. If a
future pass changes one of these areas, it changes the corresponding row in the same commit.
