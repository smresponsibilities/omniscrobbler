# OmniScrobbler Finalized Implementation Plan (Anodized Cover-Tint UI + Functional Fixes)

This document is an executable specification for an implementation worker (e.g., DeepSeek V4). Every work package (`WP-1` through `WP-7`) must be executed in order using strict TDD: inspect files first, update or write failing tests before editing source code, implement the minimum clean change, verify typecheck/tests/build cleanly, and inspect failure recovery rules before changing contracts.

Reference visual target: **Hybrid Study 0** in [ui-concepts.html](file:///C:/Users/sm/.gemini/antigravity/brain/a2f4c443-c0a9-4045-a771-d39addef1bbe/scratch/ui-concepts.html) and [UI_CRAFT_GUIDE.md](file:///d:/content-scrobbler/docs/UI_CRAFT_GUIDE.md).

---

## 0. Hard Invariants (Do Not Violate)

1. **`src/types.ts` is frozen.** Never add, remove, or rename fields on `MediaState`, `ScrobbleEvent`, `ResolvedMedia`, `Connector`, `TrackerSession`, or `Backend`.
2. **Zero outbound telemetry or CDN assets (`AGENTS.md` §2).** Never add `<link href="https://fonts.googleapis.com/...">` or any third-party URL to HTML templates, CSS, or Shadow DOM toast CSS. MV3 CSP and page CSP block external font loads and violate the zero-phone-home rule. Use bundled local/system font stacks only.
3. **Zero new runtime dependencies (`AGENTS.md` §3).** Keep `package.json` `dependencies` unchanged (or nonexistent). Pure TypeScript + CSS only.
4. **Site permissions remain opt-in (`optional_host_permissions: ['*://*/*']`).** Never add `<all_urls>` or broad host permissions to `wxt.config.ts`.
5. **Copy discipline (`unslop`).** Zero em dashes, zero filler helper paragraphs, zero numeric `%` telemetry on playback toast or popup progress displays.
6. **Tests first (`AGENTS.md` §4).** For every behavior change in `WP-1`..`WP-6`, edit or create `*.test.ts` first, confirm failure on the new assertions, implement source, then confirm green.

---

## 1. Visual Design Spec: Anodized Cover-Tint (`#3` Base + `#1` Details)

### 1.1 Exact Approved Anatomy (Hybrid Study 0)
Strictly include ONLY these elements in the popup shell (`PopupView.svelte`):
- **Top header bar**: Segmented pill navigation (`Playing`, `Sites`, `Accounts` or compact `Open Settings` pill action) matching Style `#3` (`border-radius: 999px`, active cream-blush pill). **DO NOT** include an origin domain badge with a green dot (e.g. `crunchyroll.com`) in the top bar.
- **Hero card (`.hy-hero-wrap` + `.hy-hero`)**:
  - Layered outer ambient aura (`.hy-hero-wrap::before`, blurred radial cover glow) AND inner directional spotlight directly behind the portrait cover plate (`radial-gradient(240px 140px at 14% 42%, var(--hy-spot), transparent 72%)` layered above the cover-tinted gradient `var(--hy-card-top)` to `var(--hy-card-bot)`), plus top `1px` specular rim (`inset 0 1px 0 rgba(255, 255, 255, 0.15)`).
  - **Left slot**: Portrait `50x70px` cover plate (`border-radius: 7px`) with crisp `Ep 12` / `Ch 1` / `Film` serif stamp at bottom-left (`6px` padding).
  - **Right slot**: Mono eyebrow (`ANIME · CRUNCHYROLL` / `MANGA · WEBTOONS`), sentence/title case title (max 2 lines via `-webkit-line-clamp: 2`, never 1-line ellipsis for active media), and recessed inline stepper (`- S1 E12 +` or `- Ch 1 +`) when an episode/chapter exists. **Zero `%` numbers.** Show only a `2px` bottom progress hairline during active video playback (`width` scaled cleanly).
  - **Hero subbar**: Left side uses plain muted text (`AniList · Webhook` or `Local only` when 0 connected backends). **DO NOT** render pill chips with green dots around backend names. Right side has the pill toggle button (`Pause site` / `Track site`).
- **Recent / History list in popup**:
  - Up to 8 recent items. Each row uses Style `#3` smooth `36x36px` rounded (`8px`) gradient cover thumbnail (NO letter monograms like `GH` or `DN` inside the box), stacked title + compact meta (`webtoons · 3 min ago`), and crisp right-aligned monospace status stamp (`SENT`, `QUEUED`, `VOID` for user-cancelled, `FAIL` for actual failure, `LOCAL` for unsent local).
  - **DO NOT** render a bottom `⌘K commands` / `N local entries` footer strip.

### 1.2 Offline CSS Tokens (`src/ui/theme.css`)
Replace raw `#ffffff` / `--accent: #5b5bd6` defaults with the dark-first **Anodized Cover-Tint** tokens plus complete light-mode contrast parity under `@media (prefers-color-scheme: light)`:
- Fonts:
  - `--font`: `'Space Grotesk', 'Plus Jakarta Sans', 'Segoe UI', system-ui, -apple-system, sans-serif`
  - `--font-serif`: `'Instrument Serif', Georgia, 'Times New Roman', serif`
  - `--mono`: `'IBM Plex Mono', 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`
- Apply `font-variant-numeric: tabular-nums` to steppers, timestamps, counts, stats tiles, and mono badges.
- Surface & light physics:
  - Specular hairline: `--specular: inset 0 1px 0 rgba(255, 255, 255, 0.14)` (dark) / `inset 0 1px 0 rgba(255, 255, 255, 0.7)` (light).
  - Dark defaults: `--bg: #0b090d`, `--surface: #141013`, `--surface-2: #1e171b`, `--border: rgba(255, 210, 222, 0.12)`, `--text: #f6eaed`, `--muted: #a6959b`, `--pill-bg: #f2d5da`, `--pill-ink: #2a1419`, `--accent: #f2d5da`, `--ok: #34d399`, `--warn: #f5b971`, `--danger: #fb7185`.
  - Light parity (`@media (prefers-color-scheme: light)`): `--bg: #f4f1ed`, `--surface: #fbf9f6`, `--surface-2: #ebe6df`, `--border: rgba(28, 22, 24, 0.12)`, `--text: #1c1719`, `--muted: #685b60`, `--pill-bg: #362127`, `--pill-ink: #faf5f6`, `--accent: #7b3545`, `--ok: #137a54`, `--warn: #9a5d08`, `--danger: #be1e3a`.
  - Remove `border: 1px dashed` from `.empty`; render calm bordered or clean centered guidance instead.

---

## 2. Work Packages (Execute Strictly in Sequence)

### WP-1: Cover-Tint Engine & Shared Theme Tokens
**Files**:
- Create `src/ui/cover-tint.ts` and `src/ui/cover-tint.test.ts`
- Modify `src/ui/theme.css`

**Sub-steps**:
1. **RED**: Write `src/ui/cover-tint.test.ts` asserting:
   - `coverPalette(kind, title)` returns deterministic hex/rgba tokens (`spot`, `glowA`, `glowB`, `cardTop`, `cardBot`, `pillBg`, `pillInk`, `posterGradient`, `thumbGradient`) across all 5 `MediaKind` values (`movie`, `show`, `anime`, `manga`, `novel`).
   - Empty or missing `title` falls back cleanly to a non-empty valid palette without throwing.
   - `thumbGradient(kind, title)` produces distinct gradients for different titles and uses CSS `linear-gradient(...)` with zero external URLs.
   - Run `.\node_modules\.bin\vitest.cmd run src/ui/cover-tint.test.ts` and verify FAIL (module missing).
2. **GREEN**: Implement `src/ui/cover-tint.ts` (pure palette selection hashed deterministically over `(kind, normalizedTitle)` across curated palettes: Plum/Dusk, Slate/Indigo, Emerald/Forest, Amber/Terracotta, Crimson/Obsidian) and update `src/ui/theme.css` tokens from §1.2.
3. **CHECK**: Run `.\node_modules\.bin\vitest.cmd run src/ui/cover-tint.test.ts && pnpm lint && pnpm check`.

---

### WP-2: Queue Cancelled Isolation & Instant Reading Detection
**Files**:
- Modify `src/core/queue.test.ts`, `src/core/queue.ts`
- Modify `src/entrypoints/__tests__/scrobbler.content.test.ts`, `src/entrypoints/scrobbler.content.ts`

**Sub-steps**:
1. **Read first**: Inspect `src/core/queue.test.ts` lines around `cancelEvent` and `queueSummary` to see all existing assertions.
2. **RED**:
   - In `src/core/queue.test.ts`, add/update tests proving:
     - `isCancelledEvent(event)` returns `true` iff `event.status === 'failed' && event.lastError === 'Cancelled by user'`.
     - `queueSummary(events)` excludes user-cancelled events from `failed` count (so cancelled events never trigger `"N events gave up after 6 attempts"` alerts).
   - In `src/entrypoints/__tests__/scrobbler.content.test.ts`:
     - Replace/update `formatToastDetail` expectation so numeric `%` (`%`) is NOT emitted (returns e.g. `'anime · S1E12'` or `'manga · Ch 4'`).
     - Add test verifying `startHeartbeats` fires an immediate evaluation when the `scroll` callback (coalesced within a throttle window, e.g. `400ms`) triggers.
   - Run `.\node_modules\.bin\vitest.cmd run src/core/queue.test.ts src/entrypoints/__tests__/scrobbler.content.test.ts` and confirm RED.
3. **GREEN**:
   - Export `CANCELLED_ERROR = 'Cancelled by user'` and `isCancelledEvent(event: Pick<ScrobbleEvent, 'status' | 'lastError'>): boolean` in `src/core/queue.ts`; filter `!isCancelledEvent(event)` inside `queueSummary()`.
   - Update `formatToastDetail()` in `src/entrypoints/scrobbler.content.ts` to omit `%`. Add trailing-throttled (`400ms`) `scroll` listener registration in `onVisibilityChange` inside `scrobbler.content.ts` (cleaning up listener and timer on unsubscribe). Also pass `kindLabel` / badge position (`S1E12`, `Ch 1`, `Film`) cleanly to `createPageToast`.
4. **CHECK**: Run `.\node_modules\.bin\vitest.cmd run src/core/queue.test.ts src/entrypoints/__tests__/scrobbler.content.test.ts && pnpm lint && pnpm check`.

---

### WP-3: Shadow DOM Page Toast Redesign (`src/core/page-toast.ts`)
**Files**:
- Modify `src/core/page-toast.test.ts`, `src/core/page-toast.ts`

**Sub-steps**:
1. **RED**: Inspect `src/core/page-toast.test.ts` first, then update/add tests requiring:
   - Toast renders Shadow DOM `#omniscrobbler-toast-root` with role `status`, mini cover thumb element (`data-thumb`), crisp uppercase status/position line (`Scrobbling · S1E12` or `Tracking`), title, `Cancel` button, and dismiss (`Hide`) button with SVG icon.
   - No `%` character appears anywhere in toast text unless explicitly passed in the media title itself.
   - Includes a `.countdown` bar element present and active when `mode === 'scrobbling'` (`data-countdown="active"`), inactive/hidden during `'tracking'` and `'cancelled'`.
   - Clicking `Cancel` switches state to `is-cancelled` / `CANCELLED`, invokes `onCancel()`, hides the `Cancel` button, and clears any active timer cleanly before auto-hiding.
   - Confirm RED via `.\node_modules\.bin\vitest.cmd run src/core/page-toast.test.ts`.
2. **GREEN**: Upgrade `TOAST_CSS` and DOM creation in `src/core/page-toast.ts` to match Study 0's floating toast:
   - Rounded `16px` surface (`linear-gradient(155deg, rgba(64, 38, 45, 0.96) 0%, rgba(30, 18, 22, 0.98) 100%)`), top `1px` specular rim, warm outer shadow glow, `32x44px` mini portrait cover plate (`Ep`/`Ch`/type badge), monospace eyebrow + 2-line title, pill `Cancel` button, crisp inline SVG dismiss (`×`) button, and bottom `2px` animated `15s` shrink countdown bar (`@keyframes omniscrobbler-countdown` from `scaleX(1)` to `scaleX(0)`) reset cleanly whenever `show()` enters `'scrobbling'`. Ensure `font-family` uses offline stack (`--font`, `--font-serif`, `--mono`).
   - Also keep `scrobbler.content.ts` in sync if `PageToastOptions` adds optional `kind` or `posterText` (`posterText?: string`, `tint?: { posterGradient: string; glowA: string; cardTop: string; cardBot: string }`). Keep all new fields optional so callers without them work seamlessly.
3. **CHECK**: Run `.\node_modules\.bin\vitest.cmd run src/core/page-toast.test.ts src/entrypoints/__tests__/scrobbler.content.test.ts && pnpm lint && pnpm check`.

---

### WP-4: Popup Redesign + Safe Chrome Permission Handoff + Stepper
**Files**:
- Modify `src/entrypoints/popup/PopupView.test.ts`, `src/entrypoints/popup/PopupView.svelte`, `src/entrypoints/popup/App.svelte`, `src/entrypoints/popup/Confirm.svelte`
- Export shared permission-redirect helper if pure testable (`src/core/site-toggle.ts` / `popup-permission.ts`)

**Sub-steps**:
1. **RED**: Update `src/entrypoints/popup/PopupView.test.ts` FIRST:
   - Remove the old `'42%'` assertion and explicitly assert `expect(body).not.toContain('%')` when `bestProgress` is `0.42` or `0.69`.
   - Update delivery card test: assert `Delivery` alert section is **absent** when `queue.pending === 0 && queue.failed === 0 && !syncNote`, and **present** when `queue.pending > 0`, `queue.failed > 0`, or `syncNote` is non-empty.
   - Add tests for:
     - First-run guidance (`!tracked && history.length === 0 && !session`) renders single `"Choose sites to track"` action button (`onOpenOptions` to `#sites`).
     - Recent rows distinguish user-cancelled event (`status: 'failed', lastError: 'Cancelled by user'`) as `Void` (never `Failed` badge), queued as `Queued`, sent as `Sent`.
     - Ep/Ch stepper (`-`, `+`) renders when `session` has `episode` or `chapter` and `onStep` is provided; triggers `-1` / `+1`.
     - Zero domain origin badge with dot, zero `AniList`/`Webhook` pill chips, zero `⌘K` footer, zero `GH`/`DN` letter boxes inside rows.
   - Run `.\node_modules\.bin\vitest.cmd run src/entrypoints/popup/PopupView.test.ts` and confirm RED.
2. **GREEN**:
   - **Styling & Structure (`PopupView.svelte`)**:
     - `376px` wide anodized cover-tinted shell matching Hybrid Study 0 (`Playing` / `Sites` / `Accounts` header pills: clicking `Playing` shows popup body; clicking `Sites` opens quick current-site status OR navigates to `options.html#sites`; clicking `Accounts` navigates to `options.html#accounts`; clicking Settings icon opens `options.html`). Keep `onOpenOptions(tab?: string)` backward compatible with `onOpenOptions: () => void` via optional arg.
     - Hero wrap + card driven cleanly by `coverPalette(session?.kind ?? 'show', session?.rawTitle ?? 'OmniScrobbler')` custom CSS properties (`--hy-spot`, `--hy-glow-b`, `--hy-card-top`, `--hy-card-bot`, `--hy-poster`).
     - Vertical `50x70px` serif badge (`Ep 12` / `Ch 4` / `Film`), mono eyebrow (`KIND · CONNECTOR`), bold wrapping title (`-webkit-line-clamp: 2`), recessed `- S1 E12 +` stepper (or `- Ch 4 +`), quiet `2px` bottom progress hairline on video (no `%` text!).
     - Subbar: left side plain muted string of active destinations passed via optional prop `destinations?: string[]` (falling back to `'Local log'` when empty); right side tactile pill toggle (`Pause site` / `Track site`, `aria-pressed={tracked}`).
     - Empty/idle first-run state when `!tracked && history.length === 0`: clear single `"Choose sites to track"` button.
     - Recent list: `36x36px` `.hy-thumb` with smooth `thumbGradient(kind, title)`, zero initials inside thumb, title + meta, crisp right-aligned mono stamp (`SENT`, `QUEUED`, `VOID`, `FAIL`, `LOCAL`).
   - **Chrome Popup Permission Flow (`popup/App.svelte`)**:
     - Query `connectedBackends()` on mount to pass `destinations` labels (`connectorLabel(b.id)`) cleanly to `PopupView`.
     - In `setTracked(true)` on an ungranted origin: check `await browser.permissions.contains({ origins: [pattern] })`. If `false` inside popup context (`typeof window !== 'undefined'`), DO NOT call `browser.permissions.request()` inside the ephemeral popup (which closes Chrome popup and drops the prompt). Instead, open `browser.tabs.create({ url: browser.runtime.getURL(\`options.html?grant=${encodeURIComponent(pattern)}#sites\`) })` cleanly and close popup or show status note.
     - Implement `stepSession(delta)` in `popup/App.svelte` updating `session` (`episode` / `chapter`, minimum 1 or 0) and calling `correctHistoryEntry` if a matching event exists in `history`.
   - **Copy cleanup (`Confirm.svelte`, `popup/App.svelte`)**: Replace Unicode `⚙`, remove em dashes, unify button contrast and spacing.
3. **CHECK**: Run `.\node_modules\.bin\vitest.cmd run src/entrypoints/popup/PopupView.test.ts && pnpm lint && pnpm check`.

---

### WP-5: Options IA Consolidation & Sidebar Navigation
**Files**:
- Modify `src/ui/navigation.ts`, `src/ui/navigation.test.ts`
- Create `src/entrypoints/options/Preferences.svelte`
- Modify `src/entrypoints/options/App.svelte`

**Sub-steps**:
1. **RED**: Update `src/ui/navigation.test.ts` FIRST:
   - Assert `OPTIONS_TABS` has exact 5 tabs: `sites` (`Sites`), `history` (`History`), `stats` (`Stats`), `accounts` (`Accounts`), `preferences` (`Preferences`).
   - Assert `tabFromHash` maps legacy `#rules`, `#ai`, `#backup` safely to `'preferences'` so existing deep links work without dead routes.
   - Confirm RED via `.\node_modules\.bin\vitest.cmd run src/ui/navigation.test.ts`.
2. **GREEN**:
   - Update `src/ui/navigation.ts` with 5 primary tabs + legacy hash fallback mapping (`rules` / `ai` / `backup` -> `'preferences'`).
   - Create `src/entrypoints/options/Preferences.svelte` rendering `Rules` (clean rules, blocklist, thresholds), `Backup` (import/export JSON/CSV), plus collapsible `<details>` sections for `AI tie-breaker` (`Ai.svelte`) and `Debug logs` (moved cleanly or kept inside `Backup` / `<details>`). Zero `Ai` promotion at top-level nav!
   - Refactor `src/entrypoints/options/App.svelte`: desktop `>= 760px` two-column shell (`210px` anodized left sidebar rail + spacious max `860px` content pane); `< 760px` horizontal pill strip; remove generic explainer sentence in header.
3. **CHECK**: Run `.\node_modules\.bin\vitest.cmd run src/ui/navigation.test.ts && pnpm lint && pnpm check`.

---

### WP-6: Options Feature Fixes (`Sites`, `History`, `WebhookConnect`, `Accounts`)
**Files**:
- Modify `src/entrypoints/options/Sites.svelte`, `History.svelte`, `WebhookConnect.svelte`, `Accounts.svelte`, `Rules.svelte`
- Add focused tests where logic is extracted (e.g. `history` filter helpers or `webhook` config helpers in `src/ui/` or `src/backends/webhook.test.ts` if needed)

**Sub-steps**:
1. **RED**: Add/update unit tests first:
   - If extracting `buildGrantBannerPattern(search: string)` (or helper normalizing `?grant=` from `location.search`), test valid pattern vs empty/invalid input (`src/core/site-toggle.test.ts`).
   - If extracting `formatWebhookTestPayload()` or `buildWebhookHeadersInput()`, test prefill & test ping helper cleanly.
   - Run targeted tests to confirm RED before editing.
2. **GREEN**:
   - **`Sites.svelte`**:
     - Parse `?grant=` from `location.search` on mount -> show top highlighted `Allow permission` banner with `"Allow <pattern>"` button triggering `enableSites([pendingGrant])` inside a real user-click handler (guaranteed Chrome user gesture), then clear URL query string and call `reconcileSiteRegistrations()` + `refresh()`.
     - Default `activeCategory` to `'video'` (not `'all'`) so initial load is focused and scannable.
     - Collapse `Community connector repository` inside `<details open={Boolean(repoState)}>`.
     - Replace pill/checkbox styling with clean accessible toggles and gradient badges matching Anodized Cover-Tint tokens.
   - **`History.svelte`**:
     - Use `isCancelledEvent(entry)`: render muted `Void` badge (`status-void`), ZERO `"delivery failed"` warning text, ZERO `Retry` button!
     - For true failures (`entry.status === 'failed' && !isCancelledEvent(entry)`), render inline truncated/readable `entry.lastError` text cleanly below the row meta so errors are never hidden inside `title=`.
     - `retryOne(id)`: call `await retryEvent(id)` AND `await browser.runtime.sendMessage({ type: 'sync-now' }).catch(() => {})` immediately.
     - Add `"Clear filters"` button inside empty state whenever `query || sinceDate || untilDate` is non-empty.
     - Replace `✕` button text with crisp `14x14` inline SVG trash/close icon + `aria-label`.
     - Apply smooth `.hy-thumb` artwork swatch on History rows (matching Study `#3` + Study `0`).
   - **`WebhookConnect.svelte` + `Accounts.svelte`**:
     - Load existing `backends:webhook` from `browser.storage.local` in `onMount()` and prefill `url` and formatted `headersJson`.
     - Add `"Test webhook"` button in `WebhookConnect.svelte`: validates URL + JSON headers, sends a single explicit HTTP POST (`{ event: 'omniscrobbler.test', source: 'omniscrobbler', sentAt: new Date().toISOString() }`) directly to the user-entered webhook URL, and prints exact status (`200 OK` vs HTTP status / network error).
     - In `Accounts.svelte`: when `entry.id === 'webhook'` (or any inline-form backend that is already connected), show an `Edit` button alongside `Disconnect` that toggles `WebhookConnect` open prefilled so the user can inspect, test, or update webhook URL/headers without disconnecting first!
   - **Copy pass**: Strip all em dashes from `.svelte` files (`Popup/App.svelte`, `Confirm.svelte`, `History.svelte`, `Rules.svelte`, etc.). Check with `rg "—" src/`.
3. **CHECK**: Run full unit + lint + typecheck after `WP-6`.

---

### WP-7: Final Automated Gate & Live Browser Verification
**Sub-steps**:
1. **Mandatory Static & Test Pipeline** (all must exit `0`, zero skipped/relaxed assertions):
   ```powershell
   pnpm format
   pnpm lint
   pnpm check
   .\node_modules\.bin\vitest.cmd run --maxWorkers=2 --testTimeout=60000
   pnpm build
   pnpm build:firefox
   ```
2. **Search Guards**:
   - Confirm zero em dashes in `src/`: `rg "—" src/` returns 0 matches.
   - Confirm zero remote font links in `src/`: `rg "fonts\.googleapis|fonts\.gstatic" src/` returns 0 matches.
   - Confirm `git diff src/types.ts` is completely empty.
3. **Live Chrome E2E & Visual Audit** (`.output/chrome-mv3`, isolated `--user-data-dir="%TEMP%\osm-chrome-profile"`, local mock site + webhook server):
   - Launch test Chrome (never touch personal browser sessions), verify zero runtime console errors on popup, options, and content script.
   - Capture & inspect screenshots in both dark and light OS color schemes:
     - **Popup**: Segmented pills (`Playing`, `Sites`, `Accounts`), hero spotlight behind `Ep` plate, inline stepper (`- S1 E12 +`), `AniList · Webhook` text + `Pause site`, smooth gradient row thumbs + `SENT`/`VOID`, zero `%` clutter, zero `⌘K` footer, zero `crunchyroll.com` top-right badge.
     - **Page Toast**: Trigger tracking & scrobbling on video, manga, novel; verify behind-cover glow, 15s hairline countdown bar, zero `%`, click `Cancel` -> switches to `CANCELLED` and blocks webhook delivery -> verify `VOID` in Popup/History (without `"delivery failed"` or `Retry`).
     - **Chrome `?grant=` flow**: Open an ungranted site, click enable from Popup -> lands on `options.html?grant=...#sites` banner -> click `"Allow ..."` -> content script injects and tracks immediately.
     - **Webhook Edit + Test**: Prefilled URL/headers appear on reopen, `"Test webhook"` records HTTP `200 OK` on webhook server.
     - **History Retry + Clear filters**: Failed event retries immediately on `Retry` click (`sync-now`), search/date empty state shows functioning `"Clear filters"`.

---

## 3. Failure Recovery Playbook (For the Implementation Worker)

| Symptom | Root Cause | Required Action | Never Do This |
|---|---|---|---|
| `PopupView.test.ts` fails on `'42%'` or `'Everything is delivered'` | Old assertions tested removed `%` / permanent Delivery copy | Update `PopupView.test.ts` expectations FIRST in WP-4 RED phase to assert `not.toContain('%')` and conditional Delivery visibility | Never re-add `42%` or permanent Delivery box just to keep old tests green |
| `navigation.test.ts` fails on `7` tabs or `#rules` | Tab consolidation to 5 tabs changed `OPTIONS_TABS` | Update `navigation.test.ts` to check 5 tabs AND legacy hash redirects `#rules -> preferences` | Never break `#rules`/`#ai`/`#backup` hash resolution silently |
| Chrome closes popup when requesting site permission | Calling `browser.permissions.request()` inside `popup.html` drops user focus | Open `options.html?grant=<pattern>#sites` and require user click on the banner inside `Sites.svelte` | Never auto-call `permissions.request()` inside `onMount` (Chrome throws missing user-gesture error) |
| Svelte `svelte-check` errors on runes / `$derived` / `$props` | Missing optional prop default or `Prop` type mismatch across container & view | Update `Props` interface with `?` optionality, verify all callers pass clean props, re-run `pnpm check` | Never cast props with `as any` to silence `svelte-check` |
| Vitest `maxWorkers` timeout on Windows | Default Vitest worker pool oversubscribes CPU during Svelte SSR tests | Run with `.\node_modules\.bin\vitest.cmd run --maxWorkers=2 --testTimeout=60000` | Never lower test assertions or delete failing tests |
| Shadow DOM toast loses keyframes or font metrics on host site | Host site styles leak or `:host` resets variables | Keep `all: initial;` on `:host`, define `@keyframes` directly inside `TOAST_CSS`, avoid external URLs | Never inject global `<style>` outside `shadowRoot` |
| Webhook `Test webhook` fails in unit tests or CSP check | `fetch` unmocked in unit test or wrong payload check | Trigger `fetch` ONLY on explicit button click to user's configured URL; mock `fetch` in Vitest | Never auto-ping webhook on `Accounts.svelte` mount |

---

## 4. Definition of Done

Task is DONE only when ALL conditions hold simultaneously:
1. All `WP-1`..`WP-7` steps completed and checked against Study 0 (`#3` base + `#1` spotlight glow, `Ep` cover plate, stepper, gradient row thumbs + `SENT`/`VOID`, zero `crunchyroll.com` dot badge, zero destination chips, zero footer bar).
2. `git diff src/types.ts` is empty, zero em dashes in `src/`, zero external font URLs in `src/`.
3. `pnpm format && pnpm lint && pnpm check && .\node_modules\.bin\vitest.cmd run --maxWorkers=2 --testTimeout=60000 && pnpm build && pnpm build:firefox` all pass cleanly (`exit 0`, zero skipped/failing suites).
4. Live Chrome reload + screenshot inspection confirms zero console errors and visual match across Popup, Page Toast, Options left rail, `?grant=` permission flow, Webhook Edit/Test, and History `Void`/`Retry`/`Clear filters`.
