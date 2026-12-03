# Pano flow audit

Compared OmniScrobbler at [1993a5e](https://github.com/smresponsibilities/omniscrobbler/tree/1993a5ef7d19a91dcba1b4ae47fe13aa3d9d48d4) with [Pano at cdec4cf](https://github.com/kawaiiDango/pano-scrobbler/tree/cdec4cf988e0eb120e80d31f95a0facd3abb3e31). Source inspection only; no live browser sessions, service credentials or device tests. Pano is a music application, not a video or reading connector reference. No code copied.

## Existing flows

| Flow | OmniScrobbler evidence | Pano reference / improvement |
| --- | --- | --- |
| First use | `popup/PopupView.svelte`, `popup/App.svelte`: first-run card, sites and accounts routes, permission handoff | `onboarding/OnboardingScreen.kt`: explicit steps and skip action. Provide a local-only path with an observable first successful detection. |
| Detection | `core/tracker.ts`, `core/messages.ts`: one persistent session and last active heartbeat wins | `media/ScrobbleQueue.kt`: jobs keyed by track hash, cancellation and delayed submission. Isolate chapter and playback source identity. |
| Matching | `core/resolver/index.ts`: cache, alias, connected searcher, confirmation | Preserve uncertain events before online lookup; distinguish no match, offline and rejected match. |
| Delivery | `core/queue.ts`, `entrypoints/background.ts`: durable queue, backoff, undo, manual sync | `work/PendingScrobblesWorker.kt`: batch retry with per-service accounting. Make destination-specific failures and recovery visible. |
| Correction | `core/history.ts`, `options/History.svelte`: position correction and date filters | Pano README documents remembered edits and edit/delete actions. Remember exact original identity, not a fixed chapter for a whole series. |
| User control | `core/blocklist.ts`, `popup/PopupView.svelte`: blocklist, cancel, recent history | Pano notification actions include edit, cancel, block and details. Offer equivalent recording controls without controlling site players. |

Paths in the Omni column are relative to `src/`; Pano paths are relative to `composeApp/src/commonMain/kotlin/com/arn/scrobble/`.

## Priority findings and acceptance scenarios

| Priority | Finding | Acceptance scenario |
| --- | --- | --- |
| P0 | Tracker treats all chapters of a title as one session, records the new chapter on navigation and suppresses subsequent completions (CS-091). | Read chapters 1, 2 and 3 in sequence; each completion is attributed once to its own chapter and URL. |
| P0 | `trackHeartbeat` persists the scrobbled flag before `handleHeartbeat` performs resolution and history/queue writes. An interruption in between can lose an event. | Kill worker at each persistence boundary; restart recovers the event without duplicate delivery. Persist an outbox before marking completion. |
| P0 | `correctHistoryEntry` saves fixed position fields by raw title; `trackHeartbeat` reapplies them on every episode/chapter of that title. | Correct chapter 4 to 5, then read chapter 6; chapter 6 must remain 6. Scope by original identity or explicit offset rule. |
| P1 | Single storage session and URL-based winner selection cannot isolate interleaving active tabs or distinguish two tabs on the same URL. | Play A, then B, then resume A. Preserve independent progress; ignore stale/closed-tab beats. |
| P1 | Video completion uses position fraction rather than observed playback, and reading completion accepts an end beat without dwell. | Seek to the credits or scroll instantly to the bottom; distinguish genuine consumption from a jump. Make policy configurable and explain it. |
| P1 | Undo delay is written after enqueue; alarm or online drain can race the delay. Manual sync explicitly bypasses it. | Concurrent alarm cannot deliver before the configured deadline unless the user explicitly chooses to send now. |
| P1 | History deletion is local only; queued delivery is not consulted. Correcting an already partially delivered entry changes local identity without remote correction. | Delete/correct pending item with two destinations; show and honor the intended local vs remote action, never silently resend. |
| P1 | Resolver searches only the first connected searcher; offline search errors return unresolved. Pipeline does not show a durable resolution retry state. | Offline completion survives restart; later resolution can be retried without losing local history. |
| P2 | Popup first-run guidance does not show an explicit permission/detection/completion verification journey. | Fresh install, deny permission, retry, detect supported content, record locally, optionally connect account. |
| P2 | README and original Pano comparison are behind the implementation. | Document actual threshold, history filter, correction, logger and undo support, including local-only limits. |
| P2 | CI runs lint/test/build but does not run the repository's `pnpm check` type gate. | CI checks TypeScript and Svelte before packaging both browsers. |

## Release checks

Run lint, type check, Vitest, Chromium build and Firefox build. Then exercise a fresh profile, permission denial/regrant, sequential and fractional chapters, seek/pause/resume, two tabs, offline completion, service worker termination, partial backend failure, undo, correction, local-only export/import. Record actual observations, not just a passing build. Keep host permissions opt-in and network calls restricted to explicitly connected destinations.

CS-091 addresses the first finding only. Remaining items are open; live site coverage and service interoperability are not verified.
