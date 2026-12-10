# Local ledger and private knowledge graph

**Current execution ledger (2026-12-09):** [Plan reconciliation and remaining work](PLAN_RECONCILIATION.md)
separates merged foundation, PR #44 implementations, remaining engineering, and manual release gates.

**Current repair specification:** [Consolidated Parts 1–4 audit](research/CONSOLIDATED_EXTENSION_AUDIT.md)
contains DEF-001 through DEF-028, dependencies and historical release gates. The foundation
implementation is merged; use the current execution ledger for remaining work and release evidence.

**Independent review:** [Cross-platform contracts and security review](research/CROSS_PLATFORM_CONTRACTS.md)
and [external LLM review handoff](research/EXTERNAL_REVIEW_HANDOFF.md). These identify proposed
changes and unresolved security/architecture questions, not shipped features.

**Research evidence:** [Source dossier](research/EVIDENCE_DOSSIER.md) and
[verification matrix](research/DESKTOP_VERIFICATION_MATRIX.md). Claims of support require the
corresponding validation gate, not merely a source link.

Status: the durable ledger and migration/delivery substrate are implemented; the full private
knowledge graph and category expansion remain proposed. Builds on the [competitive roadmap](COMPETITIVE_ROADMAP.md).
Keep the current local-first and opt-in privacy rules. No graph database, hosted account, automatic
recommendation service or remote inference is required.

## Historical pre-ledger gaps (not current implementation claims)

- `core/history.ts` caps history at 5,000 events and overwrites an existing id; import applies the same cap.
- `core/id.ts` collapses same-day repeats into one id; a long-term journal must distinguish real repeat
  sessions from duplicate delivery attempts.
- `core/messages.ts` resolves remotely before recording and `core/tracker.ts` sets the completion flag
  before the record is durable. Worker termination can lose events.
- `core/queue.ts` uses the current connected destinations rather than a frozen user-selected delivery plan.
  A destination marked failed for authentication cannot simply be treated as a successful migration.
- `core/history.ts` re-stamps ids during corrections, which would break durable graph references.
- `core/backup.ts` exports the full storage including connection settings. A portable history export must
  not include tokens, credentials, private diagnostic URLs or pending delivery actions by default.

These findings describe the pre-IndexedDB implementation. Do not reopen them without a current
reproduction. See the execution ledger for the residual graph and retention work.

## Target model

| Record | Stable identity and responsibility |
| --- | --- |
| Work | Local UUID; title, category, edition, source identifiers and metadata provenance |
| Unit | Local UUID and parent work; episode, chapter, lesson, article or audio segment |
| Consumption | Immutable local occurrence UUID, unit, start/end, observed intervals, completion evidence, provenance; retries reuse this UUID |
| Revision | Correction of a record with previous value, timestamp and user intent; never change occurrence UUID |
| External mapping | Work/unit, provider, provider account or instance, remote id and verified mapping confidence |
| Delivery | Occurrence/revision, explicit destination account, idempotency key, attempt state and remote receipt |
| Relationship | Edge UUID, source and target local IDs, typed relation, manual/import provenance and optional note |
| Collection | Ordered or unordered user-defined learning path or media collection |
| Privacy tombstone | Minimal deletion marker only as long as needed to prevent unwanted re-import; no retained content after purge |

Represent these as TypeScript records and indexed local tables. Evaluate IndexedDB transactions and quota
behavior before choosing the migration; keep browser.storage.local for settings. Do not introduce a
runtime dependency or switch persistence until a migration ADR and browser compatibility checks pass.

## Replaceable services: user journey

1. Record consumption with no network dependency. Commit occurrence and durable outbox before
   acknowledging completion. Save all valid local history, subject to explicit user retention controls.
2. Connect a new tracker without rewriting the journal or sending past history automatically.
3. Select source scope, destination account and date range. Produce a read-only migration preview:
   already present, ready, ambiguous, incompatible, remote newer, blocked or unknown.
4. Show destination-specific limitations (timestamps, rewatches, fractional chapters, supported
   categories, API rate limits). Require confirmation for ambiguous mapping and remote mutations.
5. Apply an explicit immutable plan, resumable by per-item receipt. Do not silently overwrite newer
   progress. Do not export to any destination outside the selected account.
6. Disconnect old service without deleting local occurrences or unrelated remote data.
7. Export versioned JSON/JSONL, CSV for inspection, and a manifest of capabilities and counts.
   Secrets and private notes excluded from portable export unless separately and explicitly requested.
   Import is previewable and idempotent; restore never replays network writes without consent.

Do not promise that a provider can represent every timestamp or repeat. Validate each adapter's
actual capabilities and implement only supported operations. Remote deletion is a separate explicit
action, never implied by local deletion or rollback. Rollback of a migration plan can stop future
writes; it cannot guarantee reversing remote writes.

## Private knowledge graph: user journey

A person watches a documentary, reads a related book, marks a research paper, listens to a podcast
and completes a course. They create a collection called "Climate systems", select those works from
their local journal and add links such as `related-to`, `part-of`, `cites`, `explains`,
`prerequisite-for` and `revisits`. A link may be directional and has optional user-authored notes.

The graph can show a timeline, an accessible list of relationships, a collection and a node detail
view. Rewatching or rereading creates a consumption occurrence, not a duplicate work. A course can
contain a video also linked to a podcast or documentary. The source URL is not the identity of the work.

Start with manually created edges and deterministic exact-ID links that the user explicitly approves.
No inference from all browsing, no automatic sensitive-topic labels, no remote embeddings or LLM
calls, no full document contents or scraping. Inferred relationships, if ever added, must be local,
opt-in, explainable and editable. Provide search, unlink, deletion with incident-edge cleanup, and
selective graph export with a preview that excludes private timestamps, URLs and notes by default.

## Tickets in dependency order

- L01: schema and migration ADR, durable local occurrence and outbox, stable identity and restart tests.
- L02: move beyond silent 5,000-row eviction; paginated retention and backup, quota failure handling.
- L03: external account-specific mappings and delivery receipts; explicit routing and retry.
- L04: destination capability matrix and read-only migration preview, no network mutation.
- L05: apply/retry/resume migration and selective portable export; imported data never auto-delivered.
- G01: stable work/unit IDs and manually created typed edges; graph integrity tests.
- G02: collections, accessible timeline/list/node view, notes and selective export.
- G03: courses, papers, podcasts and other new categories after the category pilot and schema migration.

Gate each ticket on the integration journeys in [Testing strategy](TESTING_STRATEGY.md). Do not mark
a ticket complete because a mock returns success. Real API compatibility and browser worker lifecycle
remain separate verification gates.
