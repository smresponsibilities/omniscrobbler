# Current decisions — extension first

**Current repair specification:** [Consolidated Parts 1–4 audit](CONSOLIDATED_EXTENSION_AUDIT.md)
contains DEF-001 through DEF-028, dependencies and release gates. CS-092 is merged; all
follow-up IDs remain open. Treat earlier descriptions as historical where they conflict.

Status: current sequencing decision, 2026-12-04. Supersedes conflicting proposed sequencing and language recommendations in the older research ADRs. The existing ARCHITECTURE.md documents the shipped baseline, not a mandate to retain its defects. Desktop remains a planned independent product, not cancelled. No implementation is claimed here.

## Product and language decisions

Keep the Omni family and existing OmniScrobbler name for now; no rename or registry/trademark availability claim. Use a plain-language description such as "Local-first media history and tracker sync". Explore broader Omni branding only after user research and namespace checks. Reject the external review's unsourced 80% audience-loss estimate and speculative competitor benchmarks.

Extension first: pure TypeScript, WXT, Svelte. No Rust/WASM dependency or desktop requirement. Share versioned JSON schemas, deterministic golden traces and behavior contracts, not a mandatory shared runtime. Adopt a new runtime only with measured need and explicit decision. Keep desktop Go/Wails, Rust/Tauri and hybrid native adapter options open. Pano is evidence for Rust native media adapters, not proof that the entire application must be Rust. After extension reliability and real browser gates, compare Windows GSMTC and Linux MPRIS prototypes, licensing, build complexity, crash behavior and measured whole-process memory. Desktop remains independently useful, with optional bridge; no nativeMessaging permission until it exists.

## Source-backed review of the external audit

Baseline: [b29e17e](https://github.com/smresponsibilities/omniscrobbler/tree/b29e17e197613ab7afd9aa85442a0fb247895cf1). External reviewer could read documentation but not source. Its report is hypotheses and design advice, not a line-level code audit. This reconciliation inspects source independently. [Baseline CI](https://github.com/smresponsibilities/omniscrobbler/actions/runs/47209931374) passed all six checks and 71 Vitest files; no current failing CI. No live browser/API tests were performed here.

| Finding | Source at baseline | Disposition |
| --- | --- | --- |
| Credential leakage | src/core/backup.ts:15–19 exports all local storage; backends store tokens in backends:* | Confirmed P0; explicit safe export allowlist including nested fields, prohibit secret import and outbound replay |
| Same-day ID collision | src/core/id.ts:24; UTC day digest | Confirmed; random stable occurrence ID generated once and persisted; UUIDv4 default unless measured v7 benefit justifies timestamp disclosure |
| Global session clobber | src/core/messages.ts:17–19,43–44; src/core/tracker.ts:129; src/entrypoints/background.ts:45 | Confirmed; trusted sender tab/frame/document generation, not sender-supplied identity; per-session checkpoint |
| Capture loss window | src/core/tracker.ts:129–141; src/core/messages.ts:53–93 | Confirmed; checkpoint and durable event/outbox in one commit before resolver/network |
| Correction alias | src/core/history.ts:103–114; src/core/tracker.ts:116–124 | Confirmed; scope to original identity and keep occurrence ID stable |
| Trakt historical timestamps | src/backends/trakt.ts:220 uses /scrobble/stop | Confirmed endpoint; verify current history API and timestamp behavior before replacing, mocked contracts plus authorized test |
| Remote progress regression | src/backends/anilist.ts:25–32,156–181; src/backends/mal.ts:29–36,146–183; src/backends/kitsu.ts scrobble | Partial: MAL/AniList already keep local high-water marks; remote changes and account scoping require verification, Kitsu direct PATCH needs scrutiny |
| Legacy OAuth | src/backends/anilist.ts:85; src/backends/neodb.ts:38,76; src/backends/kitsu.ts connect error points to options-page password grant | Confirmed flow concerns; audit actual options implementation and supported alternatives; no new ROPC per RFC 9700 |
| Shared-reference fake | src/core/messages.test.ts:16,20 | Confirmed; clone reads/writes or validated WXT fake-browser semantics; existing journeys already clone |
| Hardcoded test runner | run-tests.js | Already fixed in PR #11; do not repeat |
| Native incognito capture | No native app exists | Design risk, not an existing leak. Browser-wide native capture disabled by default; synthetic normal/private tests before release |
| Native host topology | CROSS_PLATFORM_CONTRACTS.md already describes host shim and IPC | Existing proposal; consolidate explicit roles when desktop begins |
| Mandatory Rust/WASM | External proposal later withdrawn | Rejected for extension; pure TS, shared fixtures |
| Performance figures and weeks | Not measured | Targets only; no schedule guarantee |

## Serialized work and release gates

E0. Safety and test foundation: safe backups/imports, fix fake serialization, actual Chromium harness against deterministic local fixtures; establish Firefox route independently. Then stable occurrence IDs, scoped corrections and multi-session capture; add regression cases before each change. Verify auth, Trakt and progress semantics against current provider documentation. Keep legacy unsupported flows visibly disabled rather than claiming modern compliance.

E1. IndexedDB ledger: migrate safely without silent loss, atomically persist occurrence/checkpoint/outbox, use transaction completion before acknowledgement; network and non-IDB asynchronous work outside transaction; indexed history pagination; no retention of every raw heartbeat. Use explicit quota behavior, validate migration and backups. Fault-inject and test real worker termination. Introduce shared JSON schemas and golden traces in TypeScript.

E2. Real-browser and coverage gate: Chromium persistent context with bundled Chromium and built extension, dynamic ID, deterministic media/reading fixtures, actual permissions and revocation, worker restart on supported Chromium targets. Firefox via independently proven web-ext/geckodriver/BiDi path; do not assume exact tool versions or API support. Test denial, navigation, tab/frame isolation and storage persistence. No claim of 183 live-supported sites. Verify representative connectors with dates; remaining catalog entries experimental or fixture-tested.

E3. Replaceable services: provider capability manifest, migration preview, explicit execution, per-account receipts and uncertainty. Local history retains timestamps regardless of destination limits. Readback or idempotency only where actually supported. No fuzzy time-window match treated as guaranteed receipt. Never automatically take over delivery while another offline writer may still be active.

E4. Product polish: local onboarding, manual entry, library, statistics, course membership separate from work identity, typed graph links and safe Markdown/CSL-JSON export. Do not rebuild full reader/PKMS software. Publish extension only after security, compatibility and store requirements verified.

D0 (later). Compare standalone Go and Rust capture prototypes; Windows WinRT is a concrete risk for Go; Linux MPRIS is feasible in both in principle. Independent background daemon, on-demand UI, separate native messaging shim and user-restricted IPC; benchmark all processes. Browser-wide OS capture off by default; no promise private windows can be distinguished. No automatic offline failover via unilateral epoch increment: a disconnected old writer cannot see the new epoch. Require acknowledged transfer or explicit recovery with reconciliation and uncertainty. No localhost fallback by default; separate threat review if needed.

## External review claims requiring further evidence

Ryot, multi-scrobbler, trakt-scrobbler, Taiga, WatchState, Readwise/Omnivore, Teal.fm, BookWyrm and macOS app-specific scrobblers merit a competitor follow-up. Treat names, capabilities and current maintenance as leads until primary sources inspected. Filename parsing, manual diary, dual elapsed/coverage metrics, PKMS export, native packaging/signing and optional permissions are useful backlog items. Do not assume SignPath eligibility, store review times, Last.fm historical limits, exact memory consumption or native messaging sandbox compatibility without checking.

## References checked for reconciliation

- [OAuth security BCP RFC 9700](https://www.rfc-editor.org/rfc/rfc9700.html): ROPC prohibited; implicit flow discouraged.
- [Playwright extension docs](https://playwright.dev/docs/chrome-extensions): bundled Chromium and persistent context, not Firefox.
- [WebdriverIO extension documentation](https://webdriver.io/docs/platforms/apps-and-extensions): Firefox addon install and BiDi extension paths; validate exact runner versions.
- [Chrome permissions](https://developer.chrome.com/docs/extensions/reference/api/permissions) and [MDN native messaging](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/Native_messaging): optional permissions and explicit native host.
- [Trakt developer portal](https://developer.trakt.tv/) and [API use policy](https://developer.trakt.tv/docs/api-use-policy): separate live scrobble and history, user-authorized migration permitted.
- [Prior evidence dossier](EVIDENCE_DOSSIER.md) and [cross-platform contracts](CROSS_PLATFORM_CONTRACTS.md): detailed background; this document controls conflicting sequencing decisions.

No code defects are fixed by this document. Implement and validate one ticket at a time.
