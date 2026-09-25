# Content Scrobbler v1.0.0

Automatically logs what you watch and read, and syncs that history to the tracking
services you already use. No data leaves your browser except direct requests to
services you explicitly connected.

## Supported sites

### Video (movies, series, anime)
- **Generic video** connector — works on any site with an HTML5 `<video>` player
  plus standard metadata (title, season, episode).

### Reading (manga, manhwa, webtoons)
- **Asura Scans**
- **Batoto**
- **MangaDex**
- **Toonily**
- **Webtoons**
- **Generic reading** connector — works on sites with standard chapter/Title DOM patterns.

## Supported backends

| Backend | Connect method |
|---|---|
| **Trakt** | Device-code flow (no redirect host needed) |
| **AniList** | OAuth via popup |
| **Simkl** | OAuth with PKCE |
| **MyAnimeList** | OAuth (planned) |
| **Kitsu** | OAuth (planned) |
| **NeoDB** | OAuth (planned) |
| **Webhook** | Generic POST — any self-hosted tracker |

## Privacy

- No telemetry, no analytics, no phone-home.
- All history is stored in `browser.storage.local` — yours alone.
- See [PRIVACY.md](PRIVACY.md) for full details.

## Install

- [Chrome Web Store](store/chrome/) · [Firefox Add-ons](store/firefox/)
- Or build from source: `pnpm build` (Chrome) or `pnpm build:firefox` (Firefox).

