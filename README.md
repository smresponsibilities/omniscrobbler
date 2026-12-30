# OmniScrobbler

A browser extension that automatically notes what you watch and read, keeps that history on
your own machine, and optionally syncs it to the tracking services you already use.

**Local-first: there is no telemetry or product analytics, and local capture needs no account.
Optional connected services, AI matching, community connectors and encrypted sync have their own
network operations. See [PRIVACY.md](PRIVACY.md) before enabling them.**

## What it does

- Notes video playback (movies, series, anime) on streaming sites you opt into, one origin at
  a time.
- Notes reading progress (manga, manhwa, webtoons, web novels) on reader sites you opt into.
- Records a local Started entry on actual playback or reader detection, then promotes that same
  occurrence when consumption qualifies. Started entries never mark items completed on a service.
- Turns both into a local history you can browse, search, correct, export, and import.
- Optionally sends completed items to Trakt, AniList, Simkl, MyAnimeList, Kitsu, NeoDB, or any
  generic webhook endpoint (which covers self-hosted trackers such as Yamtrack, Watcharr, and
  MediaTracker).

See [site compatibility and verification](docs/SITE_COMPATIBILITY.md) for the catalog,
adapter limitations, and distinction between tracking start and completed history.

## Webhook payload

The generic webhook backend POSTs the queued `ScrobbleEvent` as JSON, including its `id` so the
receiver can deduplicate repeated deliveries:

```json
{
  "id": "evt-123",
  "state": {
    "connectorId": "generic-video",
    "kind": "movie",
    "url": "https://example.com",
    "rawTitle": "Some Movie",
    "progress": 1,
    "paused": false,
    "capturedAt": 1700000000000
  },
  "resolved": {
    "kind": "movie",
    "title": "Some Movie",
    "ids": {
      "tmdb": 123
    },
    "confidence": 1,
    "source": "cache"
  },
  "status": "queued",
  "attempts": 0,
  "delivered": {}
}
```

Send the event ID (`id`) to the webhook as the idempotency key. The backend accepts optional
headers configured per endpoint.

## What it does not do

- It does not play, stream, or download content. It only reads what a page already shows.
- It does not watch pages you have not granted it access to. Site access is granted one origin
  at a time and revoked whenever you want; a fresh install holds no site permissions at all.
- It has no recommendations, no social features, and no accounts of its own.
- It does not collect telemetry. Optional network features are documented in [PRIVACY.md](PRIVACY.md).

The Library groups history by confirmed provider identifiers or known source work identifiers,
with separate entries when identity is uncertain. Personal ratings, favourites and notes are local
only, including user-defined collection tags; they are not part of history backup or encrypted history sync. Reminder dates are manually
set and displayed in the Library, not automatic release discovery or push notifications.

Import Netflix viewing activity CSV, Prime Video watch-history CSV or Google Takeout YouTube
`watch-history.json` in History. Prime Video accepts the nine documented columns, previews valid rows,
skips malformed rows, rejects unknown columns, keeps separate repeat views and makes a repeated
import idempotent. Imports are local-only activity, not completed scrobbles or provider delivery
requests. They do not use Prime Video credentials or scrape pages.
History filters combine title, date, media type, source hostname or connector, and capture/delivery
status across the full ledger, not just the current page.
Preferences supports explicit episode-range mappings scoped to an exact hostname, raw title and
source season. The observed episode is retained; rules never rewrite existing receipts.
The popup and options support system, light and dark appearance preferences.
Continue links support timestamps for YouTube, Vimeo and Twitch VODs. The Library can request the
next scheduled anime episode from AniList when a confirmed AniList ID is available and the user
explicitly checks it. A separate opt-in airing watch polls only confirmed IDs, at bounded intervals, and can be removed at any time.

## Install from source

The desktop Firefox build requires Firefox 153.0 or newer (including ESR 153).

Prerequisites: Node.js 20 or newer and pnpm 10 (`corepack enable` is the easiest way to get
the version pinned in `package.json`).

```sh
git clone <your fork of this repository>
cd omniscrobbler
pnpm install
pnpm build
```

Then load the built extension:

1. Open the extensions page in any Chromium browser (`chrome://extensions`).
2. Enable Developer mode.
3. Click "Load unpacked" and select the generated `.output/chrome-mv3` directory.

For development with reload-on-save, run `pnpm dev` instead of `pnpm build`. Build Firefox with
`pnpm build:firefox` and load the generated manifest through `about:debugging` for temporary testing.

Before opening a pull request, run the checks from [CONTRIBUTING.md](CONTRIBUTING.md):
`pnpm lint`, `pnpm test`, and `pnpm build`.

## Status

Chromium and Firefox builds, local history, resolver, destination adapters and browser fixture
journeys are implemented. Actual site support varies; see the compatibility inventory. Store and
live-site certification are separate from automated tests. Progress and the full backlog live in
[docs/TICKETS.md](docs/TICKETS.md).

## Documentation

- [docs/COMPETITOR_PARITY_HANDOFF.md](docs/COMPETITOR_PARITY_HANDOFF.md) — P0–P2 parity gaps,
  fixture evidence, and the local browser/account certification checklist.

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — the layers, the data contracts, the scrobble
  rules, and the failure model. Every design decision in the project lives here.
- [docs/PLAN.md](docs/PLAN.md) — the phases, their exit criteria, and their order.
- [docs/TICKETS.md](docs/TICKETS.md) — the executable backlog, one ticket per change.
- [docs/CONNECTORS.md](docs/CONNECTORS.md) — how to write and register a site connector.
- [docs/AUDIT.md](docs/AUDIT.md) — the security and performance audit findings.
- [CONTRIBUTING.md](CONTRIBUTING.md) — how to pick up a ticket and what a change has to pass.
- [RESEARCH.md](RESEARCH.md) — the landscape review behind the project's scope.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Work is organized as tickets in
[docs/TICKETS.md](docs/TICKETS.md), changes are test-first, and every pull request runs lint,
tests, and a build in CI.

## License

[GPL-3.0](LICENSE), matching the license family of Pano Scrobbler, the project whose approach
this one builds on.

Optional weekly/monthly activity digests use local history and require an explicit browser
notifications grant. Digests use the previous complete UTC calendar period and skip empty periods.

Learning and Journal are local pilots: explicit YouTube lesson selection, manual lessons, timestamp resume, self-reported work sessions, typed relationships and selective JSON/JSONL exports. Additional opt-in playlist preview, local music capture, explicit music delivery and Playnite session import are separate pilots.

Journal also imports extracted ListenBrainz monthly listening history JSONL files with preview, exact deduplication and separate deletion. Imported activity is not verified playback.

Sites supports exact-origin automatic destination allowlists, local-only mode and stricter per-site completion thresholds. Existing durable queue jobs are not rewritten.

Playnite cumulative game-library snapshots can be imported with a preview and explicit replacement; see docs/PLAYNITE_EXPORT.md. Learning accepts batches of user-supplied video links.

Optional Library reminder alerts use an explicitly saved local date, including dates chosen from an on-demand AniList lookup. The browser shows at most one count-only notification per chosen day, not background release discovery.

Optional local YouTube Music pilot uses explicit site access, exact track identity and observed audible playback. It is disabled by default and never enters movie/anime delivery. Last.fm, and ListenBrainz on Firefox only, support explicit single-listen submissions and separately authorized temporary automatic sessions.

User-owned YouTube playlist videos CSV exports can populate a reviewable lesson link list without an API key. Local music history has an independent export and clear action.

The custom video and reader connector wizard supports an exact origin, a literal path or one
trailing `/*` path pattern, and CSS selector rules. Preview inspects selectors on one already
granted matching tab, shows the cleaned title with its chapter number or explicit season and
episode, and requests no new host permission. Saving keeps a versioned local-only connector and can
export a safe fixture with bounded titles, selectors and numbers only, with no page URL, query,
fragment, HTML or credentials. Patterns that match no open page are refused. It does not accept
JavaScript or remote connectors.

Episode rules can also be scoped to a specific Trakt, Simkl, AniList or MAL identity. The provider's episode number is frozen when an ordinary delivery is queued; original local evidence and other destinations remain unchanged. Explicit backfill keeps its existing independent numbering contract.

Custom connector rules also support manga and novel chapter surfaces with an explicit chapter-number selector, visible foreground evidence and local-only delivery.

Opt-in MangaDex chapter watches query the selected public manga UUID and translation language at most every 12 hours per watch and one request per 15 minutes globally, subject to host/data permissions. Local labels, last discovered chapter and seen state stay local. No automatic chapter opening or reading completion; removal stops future polling.

The custom connector wizard offers **Audio fallback (Journal only)** on an explicitly tracked origin and one reviewed item page. It uses a single visible native audio control and heading only when ordinary detection has no connector. Private tabs, unapproved URLs, protected or ambiguous players, autoplay and looping are excluded. Removing the rule or revoking the tracked site stops new progress; existing Journal entries stay local and can be deleted there. This fallback never sends to providers.

The wizard also offers opt-in **Structured reading fallback** and **Structured video fallback**. Both require one exact reviewed page and matching Schema.org data. Reading requires one rendered article. Video requires one foreground native control playing the same-origin, unprotected media named in that page's metadata. Existing connectors retain priority. These are local observations, not provider scrobbles or inferred completions.

Learning supports explicitly selected public Vimeo watch/player URLs alongside YouTube, with provider-scoped identities and local-only routing. Private/unlisted access tokens are not supported.

The Preferences → Backup panel can prepare Letterboxd CSV files from your local completed films. Each UTF-8 file is strictly under 1 MB and includes its own header. It uses the date recorded on manual entries, otherwise the device's calendar date, and does not infer ratings, reviews, tags or rewatches. Title matches (including titles beginning with a formula-like character, which are escaped) and duplicate diary dates should be reviewed in Letterboxd before confirming. Nothing is uploaded.

Preferences → Backup offers an encrypted local History vault. You choose the passphrase; the extension cannot recover it. The 5,000-row/4 MiB vault never includes accounts, credentials, or pending deliveries. Unlocking a file shows a deduplicated preview without saving; confirm separately to add missing History rows. Nothing is sent to a provider.

The local export previews also prepare separate MyAnimeList anime/manga XML files and a Goodreads book CSV. The XML uses only reviewed MAL identities and a consecutive run of observed units, without guessing completion or scores. The CSV uses only an unambiguous recorded ISBN; date read requires a completed session for that edition. These are local files, not an account sync. The XML round-trips through this project's importer; neither destination's signed-in importer was exercised. Check [MyAnimeList's import screen](https://myanimelist.net/import.php) and [Goodreads import guidance](https://help.goodreads.com/s/question/0D58V00007CGp99SAD/ive-read-how-to-add-my-amazon-books-to-goodreads-but-it-appears-i-need-to-select-each-book-individually-i-have-over-300-books-from-amazon-and-would-like-to-add-them-all-is-there-a-way-to-do-a-bulk-import-thanks) before importing.

Journal can download a Maloja import file or send one explicitly reviewed observed music listen to your own Maloja server. The off-by-default, manual send uses the reviewed server origin and exact port, browser host access, applicable data permission and the API key you enter; it sends only the selected artist, track, timestamp and duration. Plain HTTP is restricted to 127.0.0.1. The key is not retained; delivery records whether a listen was attempted and no lost acknowledgement is retried. Neither the file nor the self-hosted destination enables any background routing.

ListenBrainz delivery is available on Firefox only: installed Chromium drops the identifying header required by ListenBrainz. Chromium still supports local capture and imports. Firefox delivery requires explicit authorization per observed listen or temporary automatic session. A user-entered token validates the account and authorizes submission of the selected artist, track and original listening timestamp to ListenBrainz. Credentials remain in the open view unless a separate background session is explicitly authorized; that session uses browser-session memory, not persistent local storage. Local account/outcome/timestamp/occurrence receipts prevent repeated submissions and are retained independently of cleared observed history; no automatic retries.

Explicit Last.fm delivery uses the user's registered API application key and secret, Last.fm hosted authorization and a transient session key. Credentials remain in the open view unless a separate background session is explicitly authorized. Only authorized observed artist, track, original timestamp and duration are submitted, either individually or within an explicitly enabled temporary session. Separate durable account/outcome/occurrence receipts are retained to prevent replay. Background delivery requires separate browser-session authorization.

Optional live YouTube playlist preview sends the public playlist ID and user-provided transient API key to the official YouTube Data API. Returned IDs/titles are excluded from courses and exports. An optional single discovery preview expires within 24 hours. No background refresh or hidden API calls.

Optional Playnite 10 native session pilot uses a separately installed, explicitly enabled local script extension. It records game UUID/title, SDK-reported session duration and stop timestamp in a local file. The browser imports only a user-selected file with preview and deduplication. No native messaging, background filesystem access or automatic upload.

Preferences includes approximate per-import storage usage and explicit UTC-date retention previews. Deletion is limited to a single imported activity store; stale previews are rejected and verified history, queue and receipts are not changed.

Optional temporary music delivery sessions send only newly qualified observed listens after explicit account-specific authorization, while the Journal view stays open. Credentials remain transient; sessions expire after eight hours or 100 attempts and stop on rejection, uncertainty or view closure. Existing/imported listens are not replayed. Durable receipts remain independent of local history.

Optional R3 long-form connectors are explicitly configured for an exact query-free page. Local audio, podcast, and audiobook-part playback intervals and article viewport dwell/position are stored separately from ordinary media history. No page body text, audio content, URL tokens or provider delivery. In the Sites wizard, choose **Audio (local only)** for a track or recording, or **Podcast episode** for an episode, then preview one loaded HTML audio element on the exact page. If the title and player are inside one open shadow root, enter that host’s CSS selector before previewing. The open-root option refuses closed or ambiguous roots, opaque sources and protected players. Activity is recorded only during foreground, audible playback and stays in its chosen Journal category; it does not add an RSS feed or authorize music delivery. Leaving the exact page breaks the recorded interval, including an in-place URL change that keeps the player running. Remove the rule to stop capture; observations have independent deletion and export.

Manual PDF bookmarks keep a user-entered title, edition, page and total pages locally with an independent identity. They do not inspect, upload, open or retain documents or file paths, and never infer reading completion.

Journal books support separately identified local editions with optional checksum-validated ISBN-10/13, normalized to ISBN-13, and explicit session-to-edition links. Legacy free-text labels are preserved. No automatic title merging, remote ISBN lookup, provider mutation or inferred completion.

Explicit Library-to-Journal links associate one or more captured identity keys with a user-created canonical work and optionally a book edition. No history or receipt is rewritten. Links are local and excluded from default selective Journal export unless activity is included.

Journal work resume lists retained source links for explicitly linked Library identities, without transferring positions between providers. Manual edition-specific page, chapter, percentage and audiobook-time bookmarks are stored locally, exported only with activity and do not imply completion. Unknown query/fragment parameters are not reproduced in this resume view.

Audiobook progress can be added manually or selected from a connected catalog that supports book search, after tracker consent. Audiobook editions keep chapter bookmarks and an optional listening resume position in seconds. Listened chapters record user-confirmed or observed coverage locally; observed listening marks a chapter only when supplied listening time covers its length, and recorded progress never changes work status or creates a session. Listened chapters are included only in activity exports and local Journal restore.

Podcast feed tracking accepts an RSS feed URL in Journal. Episodes are identified only by feed item GUID; the extension keeps a resume position and self-reported listened segments in bounded local storage. An episode is marked finished only by explicit action; partial progress never completes it. Feeds are fetched only on add, confirmed OPML import or manual refresh; there is no provider delivery or background refresh.

Journal podcast feed controls also accept a local OPML subscription file. The preview lists valid new feed URLs and skips duplicate or malformed entries before any network request; confirming imports fetch only the listed feeds and preserve existing feeds and GUID progress within the same bounded store.

Each stored podcast feed also has a manual refresh action. Refresh fetches only that stored feed URL, adds new episodes by GUID, keeps existing resume positions, listened segments and explicit finished state, and preserves the bounded episode window. Within the 200-episode limit, episodes with saved resume positions, segments or completion take priority even if they rotate out of the feed. The remaining slots follow the publisher's order. There is no background polling and no automatic completion.

Podcast progress export writes a local JSON file with stored feed URLs, feed titles, episode GUIDs and titles, resume positions, listened segments and explicit finished state. Browser permissions, tracker credentials and delivery receipts are excluded. Restore previews counts and accepts only this strict export into an empty podcast store, with no provider delivery.

Journal podcast controls let a user edit or delete a recorded listened segment and clear an episode's resume position. Edited segments merge with overlapping or adjacent segments; changes stay local, explicit finished state is preserved, and partial progress never completes an episode.

Journal JSON restore is local-only, strictly validates own-export schema and dependent identities, previews counts, and requires an empty journal at commit time with cross-context locking. No existing captured history or provider receipts are imported or overwritten. Work metadata can be corrected without changing category, IDs or dependent references. Selective exports cannot restore omitted data.

Explicit AniList account rating/favourite actions read the connected account and exact media ID, require confirmation, and send only the requested rating or favourite mutation. Ratings update existing entries only; no progress/status change or automatic local rating upload. Durable uncertain receipts prevent replay. Actual account certification remains required.

Separately authorized background music sessions may continue after closing Journal, using trusted browser-session storage (not persistent local storage), existing five-minute alarms, a maximum eight hours/100 attempts, and an interrupted-step marker before the existing durable receipt. Browser restart clears credentials. Stop removes authorization; an already dispatched request cannot be recalled. Disabling music capture or removing permissions revokes background authorization. Interrupted or uncertain requests are never replayed. No historical or imported listens are sent. Live browser/account verification is required.

Explicit ListenBrainz Now Playing publishes only a unique fresh active music observation after account validation and confirmation, without a completion timestamp or scrobble/history mutation. Presence attempts are limited to once per minute and never automatically replayed. Trakt completion remains exclusively sync/history; no scrobble start/stop path added.

Optional YouTube playlist discovery cache stores one public playlist ID and up to 250 video IDs/titles for at most 24 hours, never the API key. Expired/revoked cache is unavailable on read and removed on the existing browser alarm; users can delete it immediately. No API-derived data is copied into permanent learning records or exports. Google account permissions: https://security.google.com/settings/security/permissions. Live compliance review remains necessary.

Opt-in web PDF page observation supports an exact permitted query-free viewer page and a user-selected container with complete numbered page elements. Only current page number, total, title, URL and bounded foreground observation time are stored locally, not document contents or reading completion. Independent deletion; no provider delivery or native browser PDF viewer support.

Native media observation pilot: explicit single-app Windows GSMTC and Linux MPRIS source-only recorders, bounded local JSONL, preview/deduplicated import and independent deletion. No automatic provider writes or completion inference. Actual OS runtime and standalone desktop certification remain open; see docs/NATIVE_MEDIA_PILOT.md.
