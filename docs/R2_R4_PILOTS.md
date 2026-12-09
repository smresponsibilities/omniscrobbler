# R2 / R4 pilot scope

The learning store is versioned and separate from existing event, delivery and receipt schemas.
Explicit user selection assigns exact YouTube watch IDs to courses. Selected playback is routed
to local lesson evidence before the normal tracker, using existing arbitration and observed
playback rules. If no arbitration occurrence is available, no verified evidence is added and no
film/anime route is used. Manual completion is separate. A video can belong to multiple courses;
duplicate lessons within a course are rejected. Playlist membership is curated manually; no
network playlist discovery or LMS completion. Existing history/queue remains unchanged.
Deleting the last lesson association returns subsequent playback to normal site settings.

The journal is a separate versioned local store for manual work records (including music, games,
books and other categories), stable UUIDs, edition/creator labels, planned/active/finished
statuses, self-reported sessions, explicit directed edges and cascading deletion. Selective
JSON/JSONL exports omit notes and dated sessions by default. Local native imports, observed music
and provider delivery pilots are described below and in PLAN_RECONCILIATION.md. They are not a
general-purpose desktop scrobbler. Both pilots have bounded storage and reject unknown versions.

Local gates: fresh profile, real YouTube playback and seeking, selected vs unselected video with
connected tracker, reordering, repeated sessions, worker restart, multiple courses, manual lesson,
deletion, export and offline use. Verify no provider requests for selected playback. Test journal
work duplicates, distinct editions, links, deletion, status and selective export, 320px viewport
and keyboard. Cross-provider learning remains blocked until a second real provider is verified.

The association is effective on subsequent heartbeat routing; already in-flight or queued ordinary
scrobbles are not cancelled retroactively. Ordinary page tracking toasts are suppressed for selected learning videos. Use the Learning view
to inspect and remove evidence. The background route remains authoritative; the page suppression
is a UI hint only. Dedicated learning status and cancellation controls are not yet implemented.

## Music import and provider boundary

Official [ListenBrainz history exports](https://listenbrainz.readthedocs.io/en/latest/users/api/export.html) include monthly JSONL listen files. Import one extracted file at a time (4 MiB and 20,000 rows maximum; cumulative store has the same limits). Retain artist, track, release, listened timestamp and recording MSID; discard all other metadata. Reimports are idempotent for exact rows, different listen timestamps stay distinct. This is provider-reported activity, never a new verified listen or outgoing mutation. [Listen submission documentation](https://listenbrainz.readthedocs.io/en/latest/users/json.html) distinguishes transient playing-now from permanent listens. Any future adapter needs a separate listening-evidence contract, explicit opt-in and durable write identity.

Playnite snapshot import is implemented using the documented SDK exporter in PLAYNITE_EXPORT.md. It remains a cumulative counter snapshot, not session history. Bulk lesson-link entry is implemented; official API playlist discovery requires a retention/compliance design (YouTube API Data refresh/deletion within 30 days), which is not bypassed by indefinite copying into the local journal.

YouTube playlist videos CSV import is supported from user-owned data exports, using the schema at https://developers.google.com/data-portability/schema-reference/youtube. Import populates an editable link preview, never fetches titles or automatically inserts records. User confirms the course before adding. Official live playlist API discovery remains separate from this offline import.

The local YouTube Music pilot uses matching current player title and MediaSession artist/title, a single active HTML media player, exact watch ID, permission and audible-tab evidence. It stores observed intervals and qualified local listens separately. Explicit and separately authorized automatic delivery pilots are described below. Verify real metadata access in both isolated content-script worlds, ad suppression, autoplay, pause, repeat, device switching, revoke and multi-tab behavior before advertising coverage.

Second provider pilot: public Vimeo video IDs are namespace-separated from YouTube. Explicit lesson selection diverts playback before ordinary scrobble routing, and site-specific thresholds apply. Native Vimeo and player embed behavior still requires live certification. No LMS claims.

ListenBrainz explicit single-listen submission follows https://listenbrainz.readthedocs.io/en/latest/users/api/core.html. User token is transient; validate account, confirm individual qualified listen, persist claim before request, record acceptance/rejection/uncertainty. No automatic replay of uncertain requests. Real account certification still required. Last.fm now has a separate signed explicit submission pilot, described below.

Last.fm explicit submit pilot follows desktop authorization and track.scrobble (https://www.last.fm/api/desktopauth and https://www.last.fm/api/show/track.scrobble). Requires registered app credentials; protocol MD5 signing has standard-vector tests. Only explicit accepted/ignored response is settled; uncertainty is not replayed. Real provider testing and approved app registration remain required.

Live public playlist discovery uses playlistItems.list (https://developers.google.com/youtube/data/reference/rest/v3/playlistItems/list), transient credentials, max five pages, and no persistent API-derived course metadata. Durable course import remains user-owned CSV or curated links. See https://developers.google.com/youtube/terms/developer-policies for retention and other requirements; live API compliance review is still required.

Native game-session pilot: tools/playnite-session-capture.psm1 and PLAYNITE_SESSIONS.md implement opt-in Playnite 10 event capture and manual browser import. Actual Windows SDK execution, Playnite 11, and general native capture remain open.

## Current automatic music delivery scope

Both ListenBrainz and Last.fm have explicit manual delivery and separately authorized automatic
modes: an open-Journal session and a browser-session background authorization. The latter may
continue after Journal closes; credentials are held in trusted session storage, not persistent
local storage. Limits are eight hours, 100 attempts and a minimum 15-second gap from the previous
accepted request's completion. Source capture, permission, destination consent, account identity
and exclusive provider-mode ownership are enforced. Stop, revocation, expiry and uncertainty
fail closed; imported/old listens are never backfilled automatically. ListenBrainz Now Playing
is a separate confirmed presence action. Actual live capture and provider acceptance remain
unverified; unit and installed-browser primitive tests are not live remote-delivery certification.
