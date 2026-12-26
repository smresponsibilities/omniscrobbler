# Manga reader accuracy — first post-release slice

Based on PR #44 at `ff5261df118fcba2c0b4efb12903f6d08c4810ed`. The fifth live session verified one MangaDex oneshot and stable identity; it did not certify all reader modes. This PR is intentionally separate from the release candidate.

## Findings and changes

- MangaDex used full-document scroll when the page counter was absent. A paged reader fitting in one viewport could report full chapter progress despite missing chapter evidence. Runtime now reports zero without a counter and rejects malformed nonempty counters. Valid page counters still take priority. The pure fixture helper retains its explicitly supplied fallback for existing fixture consumers.
- Both dedicated readers reported active reading with image tags present even if images had not loaded or were offscreen. Require a decoded, visible panel before accumulating active reading dwell. This is a conservative visibility heuristic, not an eye-tracking or full occlusion guarantee.
- Webtoons now uses the existing reader-surface geometry rather than document scroll; surrounding comments, navigation and page height no longer contribute directly. Reject blank image attributes.
- MangaDex chapter zero and fractional values remain exact; malformed compound/alphanumeric numbers remain unnumbered instead of being truncated. No provider unit policy is relaxed.

The tracker already requires dwell and progress, preserves a same-tab same-source occurrence on reload, rejects hidden time and navigation-only completion. Its bounded cross-tab lease and video-only explicit replay are not complete manga reread semantics. Do not infer an explicit reread from a backward page turn. Translation-release UUIDs must remain distinct local evidence; canonical series/unit reconciliation requires a separate, explicit mapping and must never automatically advance a provider based on an inferred chapter. No provider contract changes here.

## Research and remaining implementation

- MAL-Sync exposes configurable manga completion percentage and fallback settings ([source strings](https://github.com/MALSync/MALSync/blob/master/assets/_locales/en/messages.json)); do not import a permissive fallback into OmniScrobbler.
- [MangaDex API documentation](https://gitlab.com/mangadex-pub/mangadex-api-docs) distinguishes release metadata and relations; chapter UUID is not a canonical work identifier.
- [SyncDex](https://github.com/Glagan/SyncDex) documents next-chapter/follow-list/history integration. This is a useful UX benchmark, not proof of current compatibility.

Remaining: paged and long-strip native acceptance, multi-tab release versus canonical-unit arbitration, explicit local reread control, release/group/language mapping, no duplicate provider progress updates, focused live fixtures, and delayed/stale SPA metadata tests. Existing dwell, provider permissions and queue safety remain unchanged.

## Verification

New pure and simulated-runtime regressions exercise production connector methods, not inserted ledger events. They are not live site acceptance. CI, browser fixture journeys and real-site native testing must certify this branch before any merge.

## Source identity hardening

MangaDex source keys now require a correctly structured UUID instead of any 36-character hexadecimal/hyphen string. Credential-bearing and non-HTTP(S) URLs cannot produce source keys. Webtoons title and episode IDs are single, positive decimal parameters; leading-zero aliases normalize to the same key, while conflicting/repeated parameters and zero IDs have no stable key. This reduces alias-based duplicate capture without claiming different MangaDex translation releases are the same occurrence. No provider writes or chapter-number inference were introduced. See the MangaDex API schema linked above and https://api.sh/docs/webtoon-episode for examples of title/episode viewer parameters.

## Reject partial counter matches and ambiguous capture inputs

A page counter must match the whole reader metadata field, not a valid-looking substring. Decimal totals, appended status text, partial matches and impossible page ranges cannot yield completion progress. Webtoons capture now rejects duplicate or malformed explicit title/episode parameters before returning media state, rather than allowing the tracker to fall back to weaker title identity when the source key is invalid. Leading-zero aliases remain accepted; legacy viewer URLs without explicit parameters still use the existing path fallback. Sixteen additional parameterized fixture cases cover these changes. Full installed-extension acceptance is still required; this does not implement canonical cross-release reconciliation or explicit rereads.

## Require release identity at capture, not only deduplication

The MangaDex capture path previously accepted any nonempty chapter path segment. Although source identity already rejects malformed UUIDs, the connector could still return a state for such a URL and leave downstream tracking to use weaker title-based identity. Capture now requires the same source identity validator and the exact MangaDex hostname. Five fixture cases verify that otherwise valid reader DOM cannot override an invalid release URL, including credential-bearing and non-web URLs. Existing synthetic numeric chapter URLs were corrected to UUID-shaped release URLs while retaining fractional chapter metadata. Page-number suffixes and unnumbered specials continue to use the release UUID. This does not verify the relationship between a valid new SPA URL and stale reader DOM; that remains a separate acceptance case.

## Ancestor visibility and clipping

A decoded image may intersect the viewport while an ancestor hides it with zero opacity or clips it outside a scrolling surface. The shared panel evidence now intersects the image and viewport with each clipping ancestor's bounding rectangle and rejects zero-opacity or display-none ancestors. Three runtime regressions exercise hidden, fully clipped and partially visible panels. This is rectangular geometry, not full occlusion, paint-order, transform, clip-path or visual perception detection. Native reader fixtures and browser acceptance are still required.

## Chapter-number and feed integrity

Compound chapter ranges such as 12-13 and 12.5 / 13 remain unnumbered instead of being truncated to a single provider unit. Webtoons capture requires HTTP(S), no URL credentials and the known desktop/mobile reader hosts, while retaining legacy viewer paths. MangaDex watch polling skips malformed relationship IDs and non-string timestamps, accepts chapter zero as an initial baseline, and preserves the existing no-notification rule for alternate releases of the same chapter. Eight additional regression cases cover these changes. This slice does not implement canonical cross-release history reconciliation or explicit rereads.

## Explicit local rereads

The trusted popup can request a new local occurrence for the completed stable-source manga chapter in the active tab. The request is bound to the exact prior occurrence, rejects stale or duplicate requests, and is consumed only by a fresh active sample of the same release. A new occurrence must earn normal reading dwell and progress; backward page turns alone cannot request a reread. The reread marker persists through sessions and completion, and completion is local without automatic resolver or destination delivery. Existing history is retained. The tracker regression covers denied access, wrong tab, duplicate request and fresh dwell. Canonical translation-release reconciliation and installed-popup acceptance remain outstanding; the popup changes must be reconciled with PR #53 before combined certification.

## Canonical chapter versus release evidence

The MangaDex chapter UUID remains the session and occurrence source key. A validated reader-header title UUID plus explicit numeric volume and unambiguous chapter form a separate canonical key. MangaDex supports volume-specific numbering resets, so absent volume metadata, specials and ranges deliberately do not authorize automatic deduplication. An atomic ledger marker records the original completed occurrence; a different release of that same canonical unit keeps its own completed local history with `alternateRelease: true` but does not automatically resolve or enqueue another provider mutation. Deletion/cancellation or a changed canonical key on the original invalidates the marker on the next completion; clearing history clears markers. Explicit local rereads remain distinct. No extra API request, title guessing or cross-site identity inference is introduced. Reference: https://api.mangadex.org/docs/ and https://github.com/md-y/mangadex-full-api/blob/master/src/shared/Manga.ts (volume reset metadata). Existing completed MangaDex history is backfilled into this marker index at ledger startup, and portable imports index newly added MangaDex rows in the same transaction. Started checkpoints, explicit local rereads, cancelled occurrences and alternate releases do not become witnesses, and existing markers stay unchanged. Live DOM coverage, missing-volume reconciliation and installed-browser alternate-release acceptance remain outstanding.

### Missing-volume ambiguity

A second release with the same validated series UUID and numeric chapter, but an absent volume on either side, now enters explicit confirmation rather than automatic resolution or delivery. The broad comparison key is not an equivalence key. Known and unknown volume witnesses are stored separately in the same ledger transaction; different explicit volumes remain independent. This is a conservative local rule, not a new network request or a claim that MangaDex numbering is globally unique. Historical import indexing is covered by the idempotent marker backfill. Existing confirmation actions require a human decision before delivery.

## Integration status (2026-12-10)

The missing-volume confirmation implementation and all four PR #55 workflows passed at `559383968352c035e449982e2a5bf5ffe6ed6c53`. The subsequent stacked merge reconciled the popup and backup files with PR #53. Combined acceptance remains pending; the historical notes above describe the state at each individual implementation step. The historical marker backfill, paged reader counters and reread near-start gate are now implemented locally (see the DEV-02 entries in `docs/TICKETS.md` and the checkpoint below). Live reader DOM verification and alternate-release installed-popup interaction evidence remain open.

## Local DEV-02 completion status (2026-12-25)

Branch `freebuff/3a2891db6aaaafecbb9ff093` now has paged reader counters for book and generic readers, the explicit reread near-start gate and the historical canonical MangaDex marker backfill. The backfill runs once per ledger boot after migration and legacy cleanup, before the ready fence resolves; portable imports index newly added MangaDex rows in the same transaction. Started checkpoints, explicit local rereads, cancelled occurrences and alternate releases do not become witnesses, and existing markers stay unchanged. Completion rules for readers without a page counter are unchanged. Local verification at `7e4070e`: focused ledger tests, full suite (182 files, 2,717 tests), lint, type check, both builds and the UI control gate passed. Exact-head CI was not checked and no live browser acceptance was run. Remaining DEV-02 scope: alternate-release review in the installed popup, live reader DOM acceptance and combined certification.

### Ambiguous release review in the popup

For newly observed MangaDex chapters, the ledger distinguishes a missing-volume comparison from
a low-confidence title match. The popup shows both choices before looking up any title. **Keep
this occurrence local** retains History and skips normal delivery, retry and bulk backfill. It does
not delete the release or block the title. **Review title match** opens ordinary confirmation
for that occurrence only; it does not enqueue a send. Neither choice changes the original release.
Backup restore never reopens an unresolved decision or makes it eligible for a later backfill.
Existing historical prompts without a recorded reason are not reclassified by guesswork.

The installed Chromium popup-document test uses seeded IDB rows and keyboard input. It checks both
choices after reload, and reads the real queue and receipts; it does not certify the toolbar popup,
live MangaDex markup or provider accounts. Unit tests separately exercise the real ledger path
producing the ambiguity, stale decisions, durable guards and the backfill preview.

Local verification for this batch: 2,723 tests across 182 files passed, including 169 focused
regressions; lint, Svelte diagnostics, both production builds and the 55-component UI inventory
passed. Installed popup execution remains **not verified**: the runner had no Chromium binary
and the official Playwright browser download returned HTTP 403. No live-reader or provider
verification is inferred from the local test suite.

### Canonical chapter isolation

A missing-volume prompt never serves as proof of a chapter identity. Deciding to keep it
local, reviewing its title separately, restarting the extension, or importing a backup
cannot turn it into a canonical witness. When there is a valid replacement for a stale
pointer, startup repairs that pointer from completed history; it does not reclassify
unmarked historical rows. Previously accepted, still-valid witnesses are retained.

Reviewing a title separately can still confirm that one record, but cannot remember a
title-wide match or mark that title as not media. Before confirming, the reader can
change their mind and keep the occurrence locally. Rereads, exact alternates and
occurrences under release review are excluded from bulk backfill.

To exercise the same keyboard and reload checks in a disposable installed extension,
run `E2_JOURNEY=manga-release-review node tests/browser/e2-chromium.cjs` (set
`E2_CHROMIUM_BINARY` for an installed Chromium or Chrome for Testing executable), or
`python tests/browser/manga-release-firefox.py` with local Selenium and geckodriver (set
`FIREFOX_BINARY` or `GECKODRIVER` if needed). The Firefox harness supplies the local
driver directly and never invokes Selenium Manager. Build the matching package first. Both use synthetic
occurrence records but real extension pages and browser IDB; neither uses a provider
account, a native toolbar popup or live MangaDex markup.


Local wave verification: 2,727 tests in 182 files (145 in the focused suite),
type checking, Chromium and Firefox builds, and the 55-component UI inventory passed.
The pinned Chrome for Testing executable 147.0.7727.15 was present, but this runner
denied a socket syscall before the browser could install the extension. This is not
an installed-browser, live-reader or provider acceptance receipt.
