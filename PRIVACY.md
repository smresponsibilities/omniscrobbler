# Privacy Policy - OmniScrobbler

**Updated:** December 9, 2026

No telemetry or analytics. Local IndexedDB history and browser.storage.local settings, connection credentials and bounded diagnostic evidence stay on the device by default. No data leaves your browser except with explicit consent to connected services or separately enabled optional lookup services. No developer-operated proxy or account is required for local history.

Permissions:
- storage: local settings and connections.
- alarms: scheduled delivery.
- scripting: opt-in injection.
- identity: OAuth authentication.
- activeTab: user-initiated access to the current tab.
- notifications: optional permission for local aggregate counts in weekly/monthly digests, off by default.

Optional host access per origin; no default granted sites. The optional wildcard permits a request for an individual origin, not automatic access to every site. Revocation stops tracking on the revoked site.

Trakt: https://api.trakt.tv and https://auth.trakt.tv; authentication and media history.
Simkl: https://api.simkl.com and https://simkl.com; authentication and media history.
AniList: https://graphql.anilist.co and https://anilist.co; authentication and progress.
MAL: https://api.myanimelist.net and https://myanimelist.net; authentication and list progress (MyAnimeList).
Kitsu: disabled.
NeoDB: existing accounts only; user-configured endpoint.
Hardcover: https://api.hardcover.app; book lookup and progress using a personal token.
KOSync: user-configured endpoint, default https://sync.koreader.rocks; reader identity and progress.
Webhook: user-configured endpoint, consent and optional local network access.
Ryot: user-configured endpoint; API token, media lookup and history.

Connected destinations may receive media titles or identifiers, progress, timestamps and authentication material needed for the selected service. Separately enabled optional LLM matching sends title/metadata queries to the user-selected endpoint with the user's key, not automatically to a developer server. Self-hosted local network access requires explicit approval where supported. No promise of browser-level encryption is made; protect your browser profile. Local history is retained until deleted or cleared; export contains portable history, not credentials. Import is inert and does not automatically replay imported history. Ambiguous delivery remains uncertain unless explicitly resolved. Disconnecting a destination does not delete its remote records.

Optional manual encrypted history synchronization sends an AES-GCM encrypted history operation log to a user-selected HTTPS WebDAV, S3-compatible object endpoint or existing private GitHub Gist containing an encrypted sync object after explicit approval and optional host permission. The endpoint receives request authentication and ciphertext; it does not receive the passphrase. URL queries and fragments, delivery credentials and active queue state are excluded from the synchronized history. Imported occurrences are local-only and are never automatically replayed. This preview synchronizes append-only occurrences, missing user pins (including media identities and site origins), and read-only triage audit evidence (occurrence IDs, receipt version digests, actions and timestamps). Existing local records and pins are not overwritten; conflicting pin choices block sync. Remote audit evidence never changes a local receipt or authorizes delivery. Remote tombstones are retained in the encrypted log but do not delete local records. Credentials and passphrases entered for this operation are not saved by the extension. The remote provider may retain encrypted objects until you remove them separately.

Personal library favourites, ratings, notes, collection tags and manually chosen reminder dates are stored only in the local browser profile. They are not transmitted to tracking destinations, included in history exports or encrypted history sync, or used for metadata lookups. They can be deleted individually or cleared from the Library. Clearing History does not automatically clear these separately saved personal entries.

Imported Netflix, Prime Video and YouTube viewing activity is stored separately in the local browser
profile. These imports are not verified completions, are not sent to providers, and are not included
in scrobble statistics, backups or encrypted history sync. Each import can be cleared separately.
Prime Video import retains only type, title, optional episode title, viewing timestamp and optional
Amazon title identifiers; it discards paths, image URLs and unrelated columns. Unknown columns are
rejected, malformed rows are skipped, and no Prime Video credentials or page scraping are used.
YouTube import retains only video identity, title and timestamp; it discards unrelated metadata.

## Contact

Open source under GPL-3.0. See the project repository for source and issue reporting.

An explicit Library schedule lookup sends only the confirmed AniList anime ID to AniList's public
GraphQL endpoint, after checking the existing host access and tracker data permissions. It does not
send a title, history, credentials, or a provider mutation. Separate per-anime opt-in airing watches can poll confirmed IDs in the background.

Optional weekly/monthly activity digest notifications are off by default and require the browser's
notifications permission. Only local aggregate counts are displayed; no titles or URLs are sent.

The local learning pilot stores user-selected YouTube video/playlist IDs, lesson progress and self-reported completion separately from scrobble history. Selected lesson playback does not create provider jobs. The manual journal stores user-entered works, editions, notes, relationships and self-reported sessions only on the device. Their separate exports are user-initiated; neither is included in automatic history synchronization or sent to tracking providers.

ListenBrainz monthly JSONL imports retain track, artist, release, listening timestamp and optional recording MSID locally. Other metadata, including usernames and source URLs, is discarded. Imports do not trigger delivery and can be cleared separately.

Optional site-specific policies are stored locally and can restrict automatic metadata lookups and destination delivery. They do not grant browser access or change existing delivery jobs.

Playnite snapshot imports retain only the local game UUID, title and cumulative playtime. They are local-only and can be cleared separately; no native process or filesystem access is used.

Optional Library date reminders reuse the existing notifications grant and display only a count of titles due that day. Manual date reminders do not use external polling. Playnite snapshots retain only local game UUIDs, titles and cumulative playtime; imported game activity stays local.

Optional YouTube Music capture is off by default, requires explicit site access and stores track title, artist, video ID and local playback evidence only. Music data is not sent unless a separate provider delivery action or temporary automatic session is authorized. Ordinary film/anime delivery does not apply to YouTube Music.

Custom video selector rules are stored locally. Preview checks title and chapter-label presence and video or reading-surface evidence on a user-selected, already enabled matching tab, without requesting a new host permission. A saved connector keeps its origin, path pattern, selectors, kind and version; a fixture export contains only those bounded fields, the cleaned title and numeric chapter or season and episode, with no page URL, query, fragment, HTML, credentials or page source. Custom captures are local-only by default and do not automatically resolve or deliver to providers.

Airing watches are disabled until explicitly enabled for a confirmed AniList anime ID. Polling sends only that ID to AniList, with existing host/data consent, at most once every 12 hours per title and once per 15 minutes overall. Remove watches to stop. Separately enabled due notifications display counts only, not titles; availability is not verified.

Custom reader rules inspect the user-selected title, chapter label and content-surface layout on an enabled origin. Chapter body text and panel images are not retained or sent. Custom reader captures remain local-only.

Opt-in MangaDex chapter watches query the selected public manga UUID and translation language at most every 12 hours per watch and one request per 15 minutes globally, subject to host/data permissions. Local labels, last discovered chapter and seen state stay local. No automatic chapter opening or reading completion; removal stops future polling.

Learning also accepts public Vimeo numeric video identities, using the same local-only playback evidence and user-selected course boundary. No private access token is retained.

ListenBrainz delivery requires explicit authorization per observed listen or temporary automatic session. A user-entered token validates the account and authorizes submission of the selected artist, track and original listening timestamp to ListenBrainz. Credentials remain in the open view unless a separate background session is explicitly authorized; that session uses browser-session memory, not persistent local storage. Local account/outcome/timestamp/occurrence receipts prevent repeated submissions and are retained independently of cleared observed history; no automatic retries.

Explicit Last.fm delivery uses the user's registered API application key and secret, Last.fm hosted authorization and a transient session key. Credentials remain in the open view unless a separate background session is explicitly authorized. Only authorized observed artist, track, original timestamp and duration are submitted, either individually or within an explicitly enabled temporary session. Separate durable account/outcome/occurrence receipts are retained to prevent replay. Background delivery requires separate browser-session authorization.

Optional live YouTube playlist preview sends the public playlist ID and user-provided transient API key to the official YouTube Data API. Returned IDs/titles are excluded from courses and exports. An optional single discovery preview expires within 24 hours. No background refresh or hidden API calls.

Optional Playnite 10 native session pilot uses a separately installed, explicitly enabled local script extension. It records game UUID/title, SDK-reported session duration and stop timestamp in a local file. The browser imports only a user-selected file with preview and deduplication. No native messaging, background filesystem access or automatic upload.

Imported activity retention is user-initiated, local-only and previewed before deletion. Unknown-date rows are retained. No automatic cleanup of imported activity or delivery receipts is performed.

Optional temporary music delivery sessions send only newly qualified observed listens after explicit account-specific authorization, while the Journal view stays open. Credentials remain transient; sessions expire after eight hours or 100 attempts and stop on rejection, uncertainty or view closure. Existing/imported listens are not replayed. Durable receipts remain independent of local history.

Optional R3 long-form connectors are explicitly configured for an exact query-free page. Local podcast/audiobook-part playback intervals and article viewport dwell/position are stored separately from ordinary media history. No page body text, audio content, URL tokens or provider delivery. Remove the rule to stop capture; observations have independent deletion and export.

Manual PDF bookmarks keep a user-entered title, edition, page and total pages locally with an independent identity. They do not inspect, upload, open or retain documents or file paths, and never infer reading completion.

Journal books support separately identified local editions with optional checksum-validated ISBN-10/13, normalized to ISBN-13, and explicit session-to-edition links. Legacy free-text labels are preserved. No automatic title merging, remote ISBN lookup, provider mutation or inferred completion.

Explicit Library-to-Journal links associate one or more captured identity keys with a user-created canonical work and optionally a book edition. No history or receipt is rewritten. Links are local and excluded from default selective Journal export unless activity is included.

Journal work resume lists retained source links for explicitly linked Library identities, without transferring positions between providers. Manual edition-specific page, chapter, percentage and audiobook-time bookmarks are stored locally, exported only with activity and do not imply completion. Unknown query/fragment parameters are not reproduced in this resume view.

Audiobook chapter progress is stored locally in the Journal. Connected catalog search sends the entered title query to connected book catalogs after tracker data consent; returned book titles, years and catalog identifiers are used to create a local work and audiobook edition and are not sent to tracking providers. User-confirmed listened chapters and explicitly supplied observed listening coverage stay local, are excluded from selective exports unless activity is included, and never change work status or history.

Podcast feed tracking stores the user-entered feed URL, feed title, episode GUIDs and titles, resume positions, listened segments and explicit finished state locally in a bounded store. Adding a feed sends one direct request to that URL with credentials omitted and redirects rejected; no tracker delivery, background polling or feed content beyond bounded episodes is retained.

OPML subscription files are read locally for preview. Valid new feed URLs are shown before confirmation; only after confirmation does the extension send direct feed requests for those URLs with credentials omitted and redirects rejected. Existing feed progress is unchanged.

Manual podcast feed refresh sends one direct request to the stored feed URL with credentials omitted and redirects rejected; no background polling. Existing episode progress and explicit finished state remain unchanged.

Podcast progress export writes a local JSON file with stored feed URLs, feed titles, episode GUIDs and titles, resume positions, listened segments and explicit finished state; browser permissions, credentials and delivery receipts are excluded. Restore reads the selected file locally, previews counts and writes only into an empty podcast store without provider delivery.

Podcast progress edits rewrite only the selected episode's listened segments or resume position in local storage; overlapping segments merge, explicit finished state is preserved, and no network request is made.

Journal JSON restore is local-only, strictly validates own-export schema and dependent identities, previews counts, and requires an empty journal at commit time with cross-context locking. No existing captured history or provider receipts are imported or overwritten. Work metadata can be corrected without changing category, IDs or dependent references. Selective exports cannot restore omitted data.

Explicit AniList account rating/favourite actions read the connected account and exact media ID, require confirmation, and send only the requested rating or favourite mutation. Ratings update existing entries only; no progress/status change or automatic local rating upload. Durable uncertain receipts prevent replay. Actual account certification remains required.

Separately authorized background music sessions may continue after closing Journal, using trusted browser-session storage (not persistent local storage), existing five-minute alarms, a maximum eight hours/100 attempts, and an interrupted-step marker before the existing durable receipt. Browser restart clears credentials. Stop removes authorization; an already dispatched request cannot be recalled. Disabling music capture or removing permissions revokes background authorization. Interrupted or uncertain requests are never replayed. No historical or imported listens are sent. Live browser/account verification is required.

Explicit ListenBrainz Now Playing publishes only a unique fresh active music observation after account validation and confirmation, without a completion timestamp or scrobble/history mutation. Presence attempts are limited to once per minute and never automatically replayed. Trakt completion remains exclusively sync/history; no scrobble start/stop path added.

Optional YouTube playlist discovery cache stores one public playlist ID and up to 250 video IDs/titles for at most 24 hours, never the API key. Expired/revoked cache is unavailable on read and removed on the existing browser alarm; users can delete it immediately. No API-derived data is copied into permanent learning records or exports. Google account permissions: https://security.google.com/settings/security/permissions. Live compliance review remains necessary.

Opt-in web PDF page observation supports an exact permitted query-free viewer page and a user-selected container with complete numbered page elements. Only current page number, total, title, URL and bounded foreground observation time are stored locally, not document contents or reading completion. Independent deletion; no provider delivery or native browser PDF viewer support.

Native media observation pilot: explicit single-app Windows GSMTC and Linux MPRIS source-only recorders, bounded local JSONL, preview/deduplicated import and independent deletion. No automatic provider writes or completion inference. Actual OS runtime and standalone desktop certification remain open; see docs/NATIVE_MEDIA_PILOT.md.

### Portable exports and manual Maloja delivery

The local Letterboxd export does not contact Letterboxd. Maloja file export stays local. If you separately review a music listen and choose to send it to your own Maloja instance, the extension sends the selected artist, track name, listen time, duration and a user-entered API key only to the approved instance. The key is not persisted by the extension. Destination consent, a pending/success/rejected local attempt record, and no automatic replay keep this separate from existing delivery and capture. The exported files are private unless you choose to share or import them.
