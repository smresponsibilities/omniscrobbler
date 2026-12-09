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
JSON/JSONL exports omit notes and dated sessions by default. No imported native playtime, automatic
music detection, Last.fm/ListenBrainz delivery, or integration of journal UUIDs into the legacy
library projection is claimed. Both pilots have bounded storage and reject unknown versions.

Local gates: fresh profile, real YouTube playback and seeking, selected vs unselected video with
connected tracker, reordering, repeated sessions, worker restart, multiple courses, manual lesson,
deletion, export and offline use. Verify no provider requests for selected playback. Test journal
work duplicates, distinct editions, links, deletion, status and selective export, 320px viewport
and keyboard. Cross-provider learning remains blocked until a second real provider is verified.

The association is effective on subsequent heartbeat routing; already in-flight or queued ordinary
scrobbles are not cancelled retroactively. Existing page tracking toasts are not yet adapted to
learning-specific cancellation or status. Use the Learning view to inspect and remove evidence.
