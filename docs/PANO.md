# What Pano Scrobbler does that this project should borrow

For current source findings and flow acceptance scenarios, see [Pano flow audit](PANO_FLOW_AUDIT.md). The ticket table below is historical; CS-075 through CS-080 have since landed, with remaining limitations documented in the audit.

Pano Scrobbler (`_ref/pano-scrobbler`, GPL-3.0) is a music scrobbler for Android, Windows and
Linux. It is not a browser extension and it does not track video or reading, so nothing here is a
port; this file records the *features* that transfer to a content scrobbler, what was worth doing,
and what was deliberately left out. The authoritative feature list is the project's own README
section "Features"; the notes below are organised by the problem each one solves.

## Transfers directly, and is now implemented

| Pano feature | This project's version | Where |
|---|---|---|
| Regex "metadata edits", user-editable, applied before scrobbling | Cleanup rules with an inline editor and a live preview | `src/core/resolver/clean.ts`, `Rules.svelte` (CS-022, CS-026) |
| Import/export settings, edits and blocklists | Whole-store JSON export/import, merged by event id | `src/core/backup.ts` (CS-014) |
| **Block songs and artists** | **Blocklist by page title substring and by site**, checked before the tracker so a blocked page never opens a session | `src/core/blocklist.ts`, `Rules.svelte` (CS-071) |
| **Export to CSV or JSONL** | **CSV export of the local log, next to the JSON envelope** | `src/core/backup.ts`, `Backup.svelte` (CS-071) |
| Charts for a time period, scrobble count graphs | Local stats: per-week and per-month counts, top titles, heatmap | `src/entrypoints/options/Stats.svelte` (CS-038) |
| Offline queue, retry in the background | Durable queue with backoff, alarm-driven drain | `src/core/queue.ts` (CS-017, CS-018) |

## Transfers, and is a ticket rather than code

| Pano feature | Why it matters here | Ticket |
|---|---|---|
| **Edit or delete an existing scrobble, remembering the edit** | History can delete an entry, but cannot fix a wrong season, episode or chapter and re-deliver it. Pano turns that correction into a remembered rule. | CS-077 |
| **Configurable scrobble point** | Pano lets the user choose the percentage (and supports "scrobble on stop"). This project hardcodes 80% video and dwell 30 s + 90% depth reading. Users watch 20-minute videos twice. | CS-075 |
| **Interactive notification with cancel** | Pano shows what was scrobbled and lets you cancel it before it leaves the device. The popup shows the queue but offers no undo window between "this was consumed" and "this was sent". | CS-078 |
| **View scrobbles from a specific time** | History filters by title substring only. Pano filters by period. | CS-076 |
| **Charts with change indicators** | Stats are absolute; there is no "+12% against last month" delta. | CS-076 |
| Debug logging (`logger/`) | Nothing is logged with a level or toggled by the user; a connector that silently returns `null` is only visible through the "last read" timestamp. | CS-080 |

## Deliberately out of scope

- **Auto-skip and mute.** Pano can skip or mute a blocked track because it owns the music player.
  A browser extension does not control the page's player and will not start trying to; the
  blocklist here controls recording only, and the options page says so.
- **Followed users, their stats, and social features.** The project's non-goals rule this out
  (AGENTS.md section 1).
- **Random pick, collage generator, home-screen widgets, weekly digests.** Pano- and
  Android-specific surfaces with no browser equivalent worth shipping.
- **Discord Rich Presence.** Listed in PLAN.md as an optional extra, and it needs a native
  messaging host; a browser extension shipping one would be a much larger trust ask than the
  feature is worth.
- **Network proxies.** The browser already has proxy configuration; duplicating it inside the
  extension would fight the user's own settings.
- **Multiple accounts per service.** Useful, but it changes the `Backends` contract and the
  `delivered` bookkeeping keyed by backend id; noted here rather than ticketed, because there is
  no evidence users want two Trakt accounts in one browser profile.

## What this comparison is not

Pano's real strength for its own domain is that it owns the platform (Android media sessions,
desktop players) and therefore sees every track that plays. This project's equivalent advantage is
the opposite: it sees *pages*, so it must resolve a messy title to a canonical entry, and the
resolver (ARCHITECTURE.md section 7) is where its accuracy actually lives. Copying Pano's
feature list is not the goal; copying its habit of letting the user correct the record is.
