# Reader accuracy — first corrective slice

Baseline: PR #44, dbbddab. The fifth live session certified MangaDex oneshot page transitions, not every reader layout or provider mapping.

## Source findings

- MangaDex already uses the chapter UUID in sourceMediaKey; translated releases with different UUIDs are distinct source occurrences. Paged counters override scroll, but malformed counters previously fell back to scroll; both named readers measured the entire document, allowing a footer, comments or a short page to inflate progress.
- Webtoons required viewer-shaped paths and image elements, but empty image attributes passed and missing/invalid episode numbers could become ambiguous unnumbered manga records.
- Tracker completion already requires observed active dwell plus progress; navigation never supplies completion for the previous chapter. Do not remove dwell or write simply on opening a chapter.
- Arbitration has a 30-second same-source concurrent-tab lease. It does not implement explicit manga reread intent; new-tab local rereading and provider-level idempotency are separate concerns. Different release UUIDs can legitimately represent the same provider chapter. Do not collapse those source IDs or map fractional/special units to fabricated integers.

## Implemented

Named readers use the actual reader surface rather than document scroll; an off-screen surface pauses capture. MangaDex malformed nonempty page counters fail closed, and Webtoons requires nonempty panel evidence and a positive explicit episode number. Added fixture regressions for chapter zero, fractional chapter, malformed counters, empty placeholders and unknown episode values.

This is a conservative source/fixture improvement. Real long-strip, virtualized, mobile and paged layouts still need acceptance on the new head. A nonempty image URL is not proof of decoded pixels; loaded-image visibility and distinct-page coverage remain follow-ups.

## Next highest-value slices

1. Capture per-page observation and visible dwell in bounded form; no rapid scrolling or direct last-page open should automatically count as consuming a whole chapter. Preserve legitimate one-page chapters.
2. Explicit local reread action with occurrence identity independent of provider progress. Test same chapter reload, duplicate tabs, deliberate reread and translated releases. Provider writes must remain monotonic or receipt-aware according to provider semantics.
3. Stable chapter-to-provider mapping preview with special/fractional representation; require consent and avoid rounding.
4. Focused live numbered/fractional MangaDex and Webtoons acceptance, including permission revocation and interrupted reading.

No provider mutations or external site acceptance were performed by this change.

## Master integration (2026-12-10)

PR #56 supersedes the earlier MangaDex scroll fallback and includes decoded panel visibility, page-counter validation, explicit rereads and canonical release evidence. The remaining Webtoons gap is a viewer whose explicit or slug episode number is absent, zero or outside the safe integer range. It now fails closed rather than recording unnumbered history. Five regressions cover this boundary. Existing valid numeric slugs and leading-zero IDs remain supported. The older permission-revocation tests are already present on master. Preserve those changes instead of overwriting the newer reader implementation. Real-site acceptance is still distinct from fixture tests.
