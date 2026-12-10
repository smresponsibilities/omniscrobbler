# Playback start and competitive audit

This is a source/contract audit, not live certification of every website.

## Benchmarks

- [Pano Scrobbler](https://github.com/kawaiiDango/pano-scrobbler): interactive notification actions and correction of now-playing metadata. Playback delay is separate from recognition. Its release notes document surfacing the last pending error.
- [Web Scrobbler webhook contract](https://github.com/web-scrobbler/web-scrobbler/wiki/Webhook-API): distinct nowplaying and scrobble events. [Connector guide](https://github.com/web-scrobbler/web-scrobbler/wiki/Connectors-development): site-specific selectors and playback state.
- [Trakt developer documentation](https://developer.trakt.tv/): dedicated start/pause/stop playback events; history writes are separate. Never implement start by writing completed history.
- [ListenBrainz JSON contract](https://listenbrainz.readthedocs.io/en/latest/users/json.html): playing_now differs from a durable listen.
- [MAL-Sync](https://malsync.moe/) and [releases](https://github.com/MALSync/MALSync/releases): resume progress and episode mapping, including split seasons and configurable manga chapter completion.
- [Universal Trakt Scrobbler](https://github.com/trakt-tools/universal-trakt-scrobbler): operation-by-site support and known limitations.
- [MDN media events](https://developer.mozilla.org/en-US/docs/Web/API/HTMLMediaElement): playing, pause, seeking and waiting are distinct states. A play request is not proof of rendered playback.

## Current contract

Local Started is durable and immediately visible; completion promotes the same occurrence. No completed provider writes on start. Short/rejected samples do not overwrite valid session identities. Incomplete starts cannot enqueue, do not count as completed statistics, and can be cancelled. Local and provider-side playback are separate.

## Open engineering work (not claimed complete)

1. Provider now-playing: optional consented start/pause/stop lifecycle for destinations that support it. A separate ephemeral lifecycle, never a retry of stale start or a second history write. Test account change, disconnect, cancellation, offline resume, duplicate tabs, worker restart and ambiguous network results. No automatic expansion of existing history consent.
2. Metadata correction at playback start: explicit source-scoped match or edit, preview and one-time versus remembered choice, list/revoke saved decisions. Avoid changing accepted delivery receipts. Do not silently rewrite raw captured evidence.
3. Resume: persist last valid position, not maximum scroll depth, with stable work and unit IDs. Distinguish current page from navigation target. Do not automatically seek without a user setting. Handle special/unnumbered chapters, absolute episode mapping, split seasons and different editions. Current start row records initial evidence, not a full resume system.
4. Playback fidelity: distinguish buffered/paused/seeking/playing, verify page-close and background behavior, classify ad/preview and cross-origin players conservatively. Do not claim generic DOM detection is comprehensive.
5. Screen certification: popup active/paused/stale/cancelled; History local starts versus completed and delivery outcomes; Sites partial grant and recovery; Accounts consent/error/retry; keyboard, zoom and narrow viewports. Screenshots from fixtures are not external-site passes.

## Release gate

Keep PR draft until all permanent workflows pass at exact HEAD. Run the local external-site audit only against a frozen green build. No live provider writes for tests without explicit authorization.
