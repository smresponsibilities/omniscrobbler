# OmniScrobbler — Market & Landscape Research

> Research date: 2025 (compiled from GitHub API sweeps, ~15 queries, 100+ projects reviewed)
> Goal: build an **open-source Chrome extension that automatically scrobbles movies/series AND manga/manhwa/webtoons/novels** while you watch/read — "Pano Scrobbler for all content."

---

## Part 1 — The inspiration: Pano Scrobbler

**kawaiiDango/pano-scrobbler** · ~2,248★ · Kotlin · GPL-3.0
https://github.com/kawaiiDango/pano-scrobbler (cloned at `_ref/pano-scrobbler`)

- Feature-rich music scrobbler for Android, Windows & Linux
- Syncs to Last.fm, ListenBrainz, Libre.fm & Pleroma
- Key features to emulate in our domain:
  - **Automatic detection** of what's playing (on-device audio recognition)
  - **Regex-based title editing/cleanup**
  - Charts & statistics, friends feed
  - Offline scrobble queue (never lose progress)
  - Multi-service simultaneous sync
  - Discord Rich Presence on desktop
- Distribution maturity worth copying: winget, AUR, APT repo, COPR, Nix flake, AppImage with auto-update

Its browser-world music equivalent: **web-scrobbler/web-scrobbler** (~3,021★) — connector-per-site architecture, the proven pattern for web detection.

---

## Part 2 — Executive summary / gap analysis

**2026-12-04 update:** The historical exclusivity claim below is superseded. WatchTrail, TMSync and other overlapping products exist. See [Competitive and category roadmap](docs/COMPETITIVE_ROADMAP.md) for current evidence and proposed work. The full combination has not been proven unique.

| Niche | Coverage | Verdict |
|---|---|---|
| Music scrobbling (web) | Saturated (Web Scrobbler) | Don't touch |
| Movies/TV auto-scrobbling | Covered by Trakt's extension + MALSync partially; mostly Trakt-only | Crowded but closed/single-service |
| Anime tracking | Well covered by **MALSync** (the giant) | Hard to compete head-on |
| Manga/MangaDex sync | SyncDex, MyMangaDex exist but MangaDex-centric only | Partial |
| Manhwa/webtoon/novel tracking | ~20 tiny projects, all local-only or single-site, mostly dead (<5★) | **Weak** |
| **Unified multi-domain scrobbler (movies + series + manhwa + novels → multiple backends, open source)** | **Nothing exists** | ✅ **Our niche** |

**Closest competitor:** `tsugi-sync/tsugi` — "Browser extension to track anime & manga progress across any platform and auto-sync to MAL, AniList, Shikimori, Bangumi" — brand new (0★), no movie support, unproven.
**The incumbent to respect:** `MALSync/MALSync` (~2,953★) — but anime/manga-focused, no general movies/series on arbitrary streaming sites as a core mission.

---

## Part 3 — Full project catalog (100+)

### A. Music scrobblers (reference architecture)
| Project | ★ | Notes |
|---|---|---|
| web-scrobbler/web-scrobbler | 3,021 | THE reference: connector-per-site music scrobbler |
| kawaiiDango/pano-scrobbler | 2,248 | Our inspiration; regex edits, charts, queue |
| elamperti/OpenWebScrobbler | 459 | Web Last.fm scrobbler |
| jnunemaker/scrobbler | 47 | Dead Ruby wrapper |
| andrey-skl/vk-scrobbler | 42 | VK→Last.fm Chrome ext |
| uoziod/chrome-soundcloud-scrobbler | 11 | Single-site |
| dadur604/ChromeManualScrobbler | 1 | Manual scrobbling |
| hermzz/youtube-scrobbler | 1 | YouTube→Last.fm |

### B. Movie/TV trackers & Trakt ecosystem
| Project | ★ | Notes |
|---|---|---|
| trakt/Plex-Trakt-Scrobbler | 1,460 | Official; Plex only |
| trakt-tools/universal-trakt-scrobbler | 631 | Universal player scrobbler (desktop players) |
| leepeuker/movary | 773 | Self-hosted movie tracking web app |
| iamkroot/trakt-scrobbler | 555 | VLC/Plex/MPC-HC/MPV → Trakt |
| razzeee/script.trakt | 363 | Kodi scrobbler |
| ellite/scrob | 387 | Self-hosted tracker; Jellyfin/Plex/Emby; Letterboxd+Trakt |
| haijeploeg/excludarr | 234 | Radarr/Sonarr library manager |
| Generator/tautulli2trakt | 64 | Tautulli companion |
| ThatGuySam/marvelorder | 55 | Marvel chronological tracking |
| IljaN/narr | 97 | Netflix audio downloader |
| Tuesday-Labs/Attention-Aware-Netflix-Player | 57 | Gaze-tracking Netflix pause |
| stigger/trakt-for-appletv | 46 | Apple TV scrobbler |
| yo-han/Traktable | 32 | iTunes/AppleTV Trakt |
| cytec/SynoDLNAtrakt | 15 | Synology DLNA |
| balsimpson/watchlist | 0 | Basic watchlist ext |
| jiullrock/Filmosmotr | 0 | Watchlist w/ genres |
| THEFZNKHAN/KeepShelf | 0 | Save anything to a shelf |
| swanson/netflix-it-now | 6 | Availability alerts |

### C. Cross-service sync engines (backend-layer competitors)
| Project | ★ | Notes |
|---|---|---|
| cenodude/CrossWatch | 814 | Sync servers/agents/trackers both ways |
| RyanYuuki/AnymeX | 1,174 | Multi-service tracker app (AL, MAL, SIMKL) |
| Michael24884/TaiYaKiAnime | 593 | Stream + sync MAL/SIMKL/AniList (mobile) |
| aayush2622/Dartotsu | 463 | Multiplatform tracking client |
| insomniachi/Totoro | 285 | Windows anime suite |
| aliyss/syncribullet | 196 | Stremio watching sync |
| anibridge/anibridge | 196 | Smart anime list bridge |
| RickDB/PlexAniSync | 337 | Plex→AniList |
| Drakonis96/plexytrack | 68 | Plex↔Trakt/Simkl |
| ByteTrix/Media-Player-Scrobbler-for-Simkl | 67 | Player→Simkl desktop |
| Febsho/SyncMeta | 25 | SIMKL/Trakt/MDBList/AniList list sync |
| Hamuko/anifunnel | 31 | Plex webhook→AniList |
| ASynX | 1 | Multi-platform tracker synchroniser |
| Sollisgold/stremio-universal-sync | 0 | Stremio↔Trakt↔IMDb addon |

### D. Anime/manga browser extensions (direct space)
| Project | ★ | Notes |
|---|---|---|
| **MALSync/MALSync** | **2,953** | **Incumbent**: MAL/AniList/Kitsu/Simkl integration into sites, auto episode tracking |
| SyncDex (Glagan) | 53 | MangaDex → MAL/AniList/Kitsu sync |
| Glagan/MyMangaDex | 49 | MangaDex → MAL |
| Glagan/tachikoma | 6 | SyncDex successor |
| TSedlar/anitrack | 29 | Tracks watching/reading → MAL/Kitsu |
| matthewdias/kitsu-updater | 15 | Streaming sites → Kitsu |
| Amndeep7/ptw-extender | 7 | Add titles to PTW lists |
| AlexVanilla/kitsu-chrome-extension | 2 | Kitsu list in toolbar |
| infectiousstupidity/ani2arr | 7 | AniList→Sonarr/Radarr |
| hantr07/anilist-oel-companion | 1 | Local OEL/manhwa library on AniList |
| TheNesur/anilist-tracker | 0 | Auto-detect manga/manhwa → AniList GraphQL |
| marcelomogami/anime-watched | 0 | Crunchyroll/Prime → personal log |
| tipptop3d/crunchyroll-anilist-integration | 0 | Crunchyroll enhancements |

### E. ⚠️ Direct competitor (closest match)
| Project | ★ | Notes |
|---|---|---|
| **tsugi-sync/tsugi** (+ naufal-djamhur/tsugi) | 0 | "Track anime & manga progress across any platform, auto-sync to MAL, AniList, Shikimori, Bangumi and many more." Brand new, zero traction, **no movies/series**, unproven. Also `tsugi-crawl`: metadata pipeline from AniList/MangaDex/TMDB scraping 80+ sites — useful reference data. |

### F. Manhwa/webtoon/manga reading trackers (fragmented, weak — the gap)
| Project | ★ | Notes |
|---|---|---|
| IsraelSGarcia/manhwa-update-tracker | 1 | Chapter tracking + update notifications |
| elghaied/checkpoint | 1 | Side-panel per-site progress saver, no accounts |
| cacadosman/manga-chapter-tracker | – | Auto-track chapters, export MAL XML |
| ichuksokoh/sloth-tracker | 0 | Scanlation site tracker (Svelte) |
| Just-404/manhwa-tracker-ext | – | Personal tracker |
| Anthony101229/manhwa-bookmark | 0 | Multi-site manhwa progress |
| FrostBy/manga-helper-standalone | 1 | Cross-platform manga progress ext |
| mightomi/TrackEm-Chrome-Extension | 3 | Auto-track TV/anime/manga/webnovels "all websites" (stalled) |
| gunjit-gyawali/ArcKeeper | 1 | Anime+manga progress, covers, stats |
| TheFluffyGx/TaleNest-Tracker | 1 | Cozy all-in-one progress tracker |
| R1ku1/NovelTrackr | 0 | Desktop app + Chrome ext pair for novels/manhwa |
| Sheikhlipu123/Toonily-Manhwa-Tracker | 1 | Userscript, Toonily only |
| RKYrude/ManhwaLog | 1 | Personal manhwa log |
| s84krish/webtoon-trackr | 1 | Webtoon updates |
| kiralyzoltan98/Webtoon-tracker-extension | 0 | Webtoons/manga/anime |
| LHO-Developments/Web-Books-Tracker | 0 | Novels/webtoons/manga table |
| AmirDjelidi/Scan-Tracker | 0 | French, auto-detects chapter |
| Radmagnificorn/comictracker_chrome_ext | 0 | Web comics |
| qalvinsuen/MangaMark | 1 | Manga bookmarks |
| Samuel-Gassama/ScansBookmark | 1 | Auto reading progress |
| atalatable/chapter-tracker | 1 | Generic chapter progress |
| ToeMash/chapterTracker | 0 | TV + manga chapters |
| GlassesNoGlasses/Manga-Update-Chrome-Extension | 1 | Update notifications |
| MurcisLuis/MangaTracker | 1 | Save manga list |
| Yui007/epsilonscan-extension | 5 | Download + progress (single site) |
| l-lin/mr-tracker-chrome | 2 | Manga activity |
| SouzaCode/MangaBookmark | 3 | Chapters |
| Shaj33/MangaDex-Tracker | 0 | Latest-chapter tracking |

### G. Novel/light-novel trackers (adjacent gap)
| Project | ★ | Notes |
|---|---|---|
| wessleyn/xianxia-bot | 2 | Universal web-novel habits tracker + recs |
| l-lin/wn-tracker-chrome | 1 | Web-novel activity |
| mEp3ii2/Light_Novel_Tracker_Extension | 0 | Auto-log LN reading |
| OskichanI/novel_tracker | 0 | Bookmark-style |
| rishabh-yadav11/Inkloom | 0 | Self-hosted novel aggregator |
| Hussain7Abbas/storylens | 0 | Character/place glossary overlay |

### H. Mobile/desktop tracker apps (feature references)
| Project | ★ | Notes |
|---|---|---|
| NyanTV/NyanTV | 106 | Android TV, AL+MAL+Simkl |
| Kluzko/manga-track | 3 | Rust desktop manga tracker, reliability focus |
| Cosmiir/Logia | 6 | Tauri library: movies→games everything |
| PERP02/M3-Tracker | 0 | Desktop manga/manhwa/manhua tracker |
| FadaBoop/Doki | 1 | Manhwa reader+tracker |
| Ero-gamer/Weeber | 0 | Kotatsu fork reader |
| atrixexplorer/Atrix-Explorer | 4 | Reader browser w/ automation |
| jckli/mangaupdates-bot | 41 | Discord bot, chapter notifications |
| techmengg/shujia | 8 | Community manga/manhwa directory+tracker |

### I. Metadata & data resources (useful infra)
| Project | ★ | Notes |
|---|---|---|
| manami-project/anime-offline-database | 1,325 | Offline anime dataset w/ cross-site IDs — gold for title matching |
| SIMKL/API | 41 | Simkl API docs |
| Mahcks/blockbusterr | 128 | Trending discovery → Radarr/Sonarr |
| duncanlang/Letterboxd-Extras | 90 | Letterboxd add-on features |
| trossr32/sonarr-radarr-lidarr-autosearch | 188 | URL-based servarr search pattern |

### J. Misc / noise filtered out
Several query hits were unrelated (Chinese political repos, W3C docs, CloudStream pirate extensions, subscription TUIs). Excluded intentionally.

---

## Part 4 — Key technical patterns observed

1. **Connector architecture** (web-scrobbler, MALSync): each site gets a small config/module declaring how to extract `{title, episode/chapter, progress, duration}` from the DOM. This is the proven scalable model — adopt it.
2. **Scrobble rules**: trigger at ~80% watched (Trakt convention) or last-page/chapter-open (reading). Debounce, don't double-submit.
3. **Offline queue**: Pano's approach — store pending events in `chrome.storage`, retry with backoff.
4. **Title matching is the hard problem**: site titles are messy ("Solo Leveling S02E05", romanization variants). Solutions seen:
   - Regex cleanup rules (Pano)
   - Cross-reference offline databases (manami-project)
   - Search APIs (AniList GraphQL, TMDB, MangaDex, MangaUpdates)
   - User confirmation popup when confidence < threshold
5. **Auth**: OAuth per service (Trakt, Simkl, AniList, MAL have public APIs; MAL requires PKCE).
6. **MV3 constraints**: service worker sleeps → persist state to storage, use alarms for retries.

## Part 5 — Feature matrix: what would make ours unique

| Feature | MALSync | Trakt ext | tsugi | Small manhwa tools | **Ours** |
|---|---|---|---|---|---|
| Auto movies/series | partial | ✅ (Netflix etc.) | ❌ | ❌ | ✅ |
| Auto manga/manhwa | ✅ | ❌ | ✅ | manual/local | ✅ |
| Web novels | ❌ | ❌ | ? | ❌ | stretch goal |
| Multi-backend sync | AL/MAL/Kitsu/Simkl | Trakt only | AL/MAL/Shiki/Bangumi | none/local | Trakt+Simkl+AL+MAL+Kitsu |
| Open source | ✅ GPL | ❌ | ✅ | mixed | ✅ |
| Regex title fixes | ✅ | ❌ | ? | ❌ | ✅ (from Pano) |
| Stats/charts | basic | basic | ? | ❌ | ✅ (from Pano) |
| Offline queue | ✅ | ❌ | ? | ❌ | ✅ |

## Part 6 — Risks
- **MALSync is huge and beloved** — differentiate via movies/series + manhwa focus + polish, don't fight on anime-streaming coverage day one.
- Site DOM changes break connectors constantly (see every project's issue tracker) — mitigate with resilient selectors + easy connector authoring.
- Piracy-adjacent sites: track *any* site generically rather than endorsing specific ones.
- API quotas: AniList rate-limits GraphQL; batch updates.

## Part 7 — Recommended MVP
1. MV3 Chrome extension, TypeScript, Vite
2. Connector manifest for ~10 sites: Netflix, Prime Video, Disney+, Hotstar + MangaDex, Asura, Bato.to, Webtoons, Toonily
3. Backends v1: Trakt (movies/series) + AniList (manga) — OAuth
4. Local-first storage, scrobble queue, confirm-popup for low-confidence matches
5. Then expand: Simkl/MAL/Kitsu, regex editor, stats dashboard (Pano-style charts)

---

# Part 8 — Research Round 2 (deeper sweep, ~120 more projects)

Queries added: jellyfin/stremio plugins, aniyomi/mihon/kotatsu ecosystem, audiobook tracking, userscripts, Shikimori/Bangumi, manga APIs (MangaUpdates), skip-intro extensions, watch-progress savers, Discord Rich Presence, Flutter/iOS trackers, self-hosted manga servers (Komga/Kavita/Suwayomi).

## K. The manga-app extension ecosystem (huge — connector goldmine)
The Mihon/Tachiyomi family proves that a **declarative per-site parser model** scales to 1000+ sites. Their `extensions-source` repos are direct blueprints for our site connectors.
| Project | ★ | Notes |
|---|---|---|
| mihonapp/mihon | 23,084 | FOSS manga reader for Android (Tachiyomi successor) |
| Kareadita/Kavita | 11,543 | Self-hosted reading server (books/comics/manga) |
| keiyoushi/extensions | 14,773 | Mihon extension repo (100s of site parsers) |
| keiyoushi/extensions-source | 4,592 | Parser source code — **study these as connector templates** |
| KotatsuApp/Kotatsu | 8,276 | Android manga reader; kotatsu-parsers lib (314★) is a standalone parser library |
| Suwayomi/Suwayomi-Server | 7,507 | Tachiyomi rewritten for desktop/server + WebUI |
| gotson/komga | 6,598 | Media server for comics/manga with API & KOReader sync |
| komikku-app/komikku | 4,596 | Mihon fork |
| nekomangaorg/Neko | 2,779 | MangaDex-focused reader |
| aniyomiorg/aniyomi | 7,625 | Anime+manga app (video + reader in one — our exact content mix) |
| aniyomiorg/aniyomi-extensions | 849 / Kohi-den/extensions-source 532 | Anime *site* parsers |
| yuzono/tachiyomi-extensions | 867 | Another fork parser repo |
| KotatsuApp/kotatsu-syncserver | 104 | Reference impl of user-data sync server |
| AngeloSha/uchiyomi | 21 | Self-hosted webtoon-first PWA w/ AniList sync — close cousin of our idea |
| DokiTeam/Doki | 110 | Kotatsu continuation |
| C9Glax/tranga | 389 | Auto download-monitor manga (Docker) |
| johagan94/mocha-server | 0 | Komga fork w/ **multi-tracker sync** — check its tracker adapters |
| dyphire/KomgaBangumi | 135 | Komga↔Bangumi metadata scraper |

## L. Stremio/Jellyfin/Plex addon ecosystem (movie-side patterns)
| Project | ★ | Notes |
|---|---|---|
| jellyfin/jellyfin-plugin-trakt | 294 | Official Trakt plugin |
| SageTendo/mal-stremio-addon | 65 | MAL lists inside Stremio |
| Jenrykster/animeo | 62 | Stremio + AniList tracking integration |
| Saadiq8149/AnilistStream | 36 | Streaming + AniList list sync addon |
| atharvkharbade/anisync-addon | 15 | Stremio addon unifying MAL+AniList+Simkl accounts |
| mralanbourne/kitsu-stremio-addon | 2 | Serverless Kitsu progress-sync addon (v1 deprecated) |
| luall0/jellynext | 153 | Per-user virtual Trakt-recommendation libraries |
| coveninja/cove | 111 | Cross-platform streamer w/ TMDB + tracking |
| varunsalian/debrify | 460 | Debrid mgmt + Trakt progress sync |
| giaaaacomo/SYNCIO | 0 | Deep Stremio↔Trakt sync |
| Affoghiamoci/MultiSync | 0 | Trakt/Letterboxd → Stremio lists |
| ericvlog/trakt-sync-rating-addon | 9 | Stremio Trakt ratings |
| detain/phlix-plugin-trakt | 1 | Phlix scrobbler |
| jpgimenez/ha-addon-scrob | 0 | HA wrapper for Scrob |
| ruizkinio/Jumpgate | 4 | Kodi-as-Stremio-player w/ Trakt sync |

## M. Userscripts & AniList/MAL enhancement layer
| Project | ★ | Notes |
|---|---|---|
| lolamtisch/KissAnimeList | 24 | Predecessor of MALSync (same author) |
| hohMiyazawa/Automail | 177 | AniList enhancements (mature userscript) |
| pilar6195/AniList-Extras | 62 | AniList QoL additions |
| gilmoreg/doukiscript | 56 | AniList→MAL import tool |
| zenjahid/Anime-Sync | 4 | Userscript auto-sync watching→AniList across platforms |
| mysticflute/ani-list-unlimited | 29 | Script collection |
| johnthreekay/anilist-custom-entries | 0 | Client-side custom entries w/ GitHub sync — local-first pattern |
| OnlyArchanos/Tsun_Exporter + Tsun_Importer | 5+3 | Chrome ext exporting WeebCentral lists → MAL / Atsu.moe — CSV-based cross-service flow |
| loadletter/mangaupdates-urlfix | 63 | MU enhancement |
| voidnyan/void-verified | 1 | AniList social suite |

## N. Skip-intro & playback enhancers (adjacent UX features)
| Project | ★ | Notes |
|---|---|---|
| aniskip/aniskip-extension | 89 | Skip anime OP/ED via crowdsourced timestamps (AniSkip API) — could integrate "auto-next-chapter/episode" UX |
| Adoto24/skipsensei | 3 | Detects current anime episode + skip button |
| YashvirGaming/crunchyroll-auto-skip-pro | 6 | Crunchyroll auto-skip |
| DenisGas/jut.su_next-series | 1 | Autoplay-next pattern |
| gabrielcnb/yt-skip-watched | 0 | Watched-detection via DOM progress bar |
| McFck/kick-video-time-saver | 0 | VOD progress persistence |
| hassanmsthf11/youtube-continue-watching-pro | 0 | Resume dashboard + gamified stats |
| sirishapriya04/PausePoint | 0 | Timestamp resume |
| ArSn/chrome-amazon-video-progress-resetter | 1 | Amazon progress manipulation |

## O. Discord Rich Presence for anime/manga (Pano-parity feature refs)
| Project | ★ | Notes |
|---|---|---|
| hoangvu12/kaguya-discord-rpc | 5 | Electron watch/read + RPC |
| xShive/AniPresence | 5 | Progress→MAL + Discord presence hub |
| Sandelier/MangaPresence | 2 | **Browser extension** reading/watching → Discord RPC |
| x6ns/mangalib-discord-rpc | 1 | MangaLib presence |
| BasicVariable/Zoro-DiscordRPC | 0 | Site-scrape based RPC |

## P. Mobile/desktop tracker apps (round 2 — feature/UI references)
| Project | ★ | Notes |
|---|---|---|
| hacan359/tonkatsu_box | 512 | Games/movies/TV/anime collection organizer |
| roshancodespace/ShonenX | 326 | Flutter discovery+tracking+streaming |
| subrotokumar/kurumi | 81 | Unofficial AniList client |
| Atelier-Shiori/Shukofukurou-iOS | 30 | AL+Kitsu+MAL iOS tracker |
| emp0ry/AnimeShin / MiruShin | 17+18 | AniList companions w/ external players |
| meesam4687/zenbu | 12 | AniList + Mangayomi extensions |
| XVX-016/OtakuLog | 6 | Local-first anime & manga logger |
| HUNTERZEN/aniwhere | 3 | Flutter w/ tracker sync + extensions |
| helmrich/Kisetsu | 8 / Mikunj/Ookami | 15 iOS Kitsu trackers |
| AieXile/AnimeTrack | 12 | Bangumi/TMDB dual-source, WebDAV sync |
| George-Miao/forrit | 9 | Elegant Bangumi tracker/downloader |
| ewiro/GameArchive | 7 | Steam playtime + Bangumi progress combo |
| SH1N15/anilog-tracker | 2 | Local-first, optional WebDAV — privacy pattern |
| allanabiud/takion | 5 | Metron comic pull-list tracker |
| anonhacker47/Vertigo | 37 | Self-hosted comic collection tracker |
| Leturgone/ComicTrack | 1 | Compose MVI comic tracker |
| ngminhtrang1999-eng/collection | 1 | Light novel + comic + film combo |
| trakt/trakt-android | 63 | Official open Trakt client — API usage reference |

## Q. Sync/CLI tools between services
| Project | ★ | Notes |
|---|---|---|
| ipmanlk/anilist-to-mal-sync | 25 | List migration tool |
| ruflas/crunchyexporter-cli | 12 | Crunchyroll history → AniList/MAL w/ auto series matching — matching logic reference |
| Gilfaro/ani-sync | 9 | Rust multi-platform CLI |
| bokusu/animeManga-autoBackup | 15 | MAL backup automation |
| andrewl33/mangaupdates-to-mangadex | 4 | MU chapters → MD follows |
| henrik9999/mangaupdates-old-id-mapping | 5 | ID-migration dataset — ID mapping problem is real |
| kirtanp98/mangaupdates-graphql-api | 7 / Mohamed-Ali-K/MangaUpdate-API | MU API wrappers |
| kore-signet/py-manga | 17 | MU python lib |
| FourrierMeow/manga-updates-api-client | 2 | Python client |
| igorquintaes/Discans | 10 | Discord chapter-release notifier |
| jckli/mangaupdates-bot | 41 | Chapter notifications bot |
| Symphoria/hoodwink | 5 | Email release notifier |

## R. Audiobook/book tracking (adjacent content type)
| Project | ★ | Notes |
|---|---|---|
| xairoo/audiobookshelf-tracker | 5 | ABS listening-history web app |
| mildman1848/abs-tracked | 1 | ABS history + two-way sync |
| operationETH/ABSulli | 8 | ABS dashboard w/ activity graphs |
| Navino16/Librarr | 2 | Requests for ebooks/audiobooks/music |
| faulker/book-release-tracker | 0 | Series release watcher |
| MiguelSchneider/kindle-library | 0 | Kindle docs + read tracking ext |
| mskelton/scholar | 1 | Docs reading-progress ext |
| 0nis/ao3-read-tracker + eiimie/bookmark-of-our-own | 0+0 | AO3 fic progress trackers — fanfic is another underserved content type |
| Wolfsblvt/xkcd-reading-tracker | 0 | Niche serial tracker |
| priya011006/Notify-Chrome-extension | 0 | Progress + AI summaries trend |

## S. Shikimori / Bangumi regional ecosystems
| Project | ★ | Notes |
|---|---|---|
| cawa-93/play-shikimori-online | 31 | Watch on Shikimori + **auto-sync list** |
| qt-kaneko/Shikiplayer | 35 / Malanavi/Watch-and-download-on-Shikimori | 33 | Player add-ons |
| vslaqa/shikimori-episode-editor | 0 | Fast episode counter |
| Festov/anishiki | 0 | Name→series fuzzy finder button |
| icedrip/BangumiTracker | 0 | SwiftUI Bangumi client |
| zhangchi0104/bangumi-tracker.rs | 0 | Rust client |
| Misaka-NO1/anime-tracker | 1 | Bangumi schedule tool |
| Fanxiaoyao66/anime-taste | 1 | Jellyfin history + AniList tags recommender |
| bill3129066/ani-radar | 0 | Real-time rating dashboards |

## T. Round-2 takeaways (delta from Round 1)
1. **The Mihon/Kotatsu/Suwayomi ecosystem validates everything**: per-site declarative parsers scale to thousands of sites; their repos (`keiyoushi/extensions-source`, `kotatsu-parsers`) should be mined when designing our connector schema.
2. **Aniyomi already merges video+manga in one app** on Android — but nothing equivalent exists in the browser.
3. **`uchiyomi`** (webtoon PWA + AniList sync) and **`tsugi`** remain the only browser-side cousins; both tiny/new. Gap still open.
4. **Multi-tracker sync servers exist** (`johagan94/mocha-server`, `CrossWatch`, `anibridge`) — reuse/adapt their backend adapters rather than writing from scratch.
5. **ID mapping across services is a known hard problem** (`manami-project`, `henrik9999/mangaupdates-old-id-mapping`, `anibridge`). Budget real effort for a title/ID resolution layer.
6. **Adjacent content types nobody covers**: fanfic (AO3), web novels, light novels, comics pull-lists, audiobooks — potential differentiators beyond MVP.
7. **Crowdsourced timestamps (AniSkip)** show community-data models work; a future "community title-fix database" could be a moat.
8. Discord Rich Presence for reading is a loved niche feature (Pano has it for music) — cheap to add via extension + native host later.

---

# Part 9 — Research Round 3 (~110 more projects)

New angles: self-hosted trackers (Yamtrack/MediaTracker/Watcharr/Ryot), Aidoku/Paperback iOS source ecosystems, manga library managers, Letterboxd tooling, Crunchyroll site-enhancement extensions, ListenBrainz/multi-scrobbler servers, anime stats services.

## U. Self-hosted all-media trackers (backend/destination candidates)
| Project | ★ | Notes |
|---|---|---|
| FuzzyGrim/Yamtrack | 3,440 | Self-hosted media tracker; big import/export ecosystem below |
| sbondCo/Watcharr | 1,481 | Self-hosted watched list: movies, TV, **anime**, games |
| bonukai/MediaTracker | 929 | Movies/TV/games/books/audiobooks + Jellyfin plugin + Kodi addon + HA integration |
| IgnisDa/ryot (via packaging repos) | – | Self-hosted media & fitness tracker |
| osaidahmed/Docket | 0 | Tracker for movies, TV, anime, manga, games, books, comics, board games — exact same breadth as our target |
| LuigiEspinosa/cuatro-tracker | 0 | Privacy-first everything-tracker (watch/read/play) |
| TonyMontania/Omnio | 5 | Local-first hobby tracker incl. donghua & manga |
| Alameen1433/SceneStack | 45 | Personal watch-list |
| ellite/scrob | (387) | Already listed — the closest self-hosted "scrobble hub" |

### Yamtrack's surrounding migration ecosystem (proves demand for history portability)
| Project | ★ | Notes |
|---|---|---|
| GideonBear/wtyt | 1 | Webtoon integration for Yamtrack |
| reneabreu/yamtrack-importer | 1 | TV Time/Crunchyroll history → Yamtrack |
| DevonLobb/Kodi-Yamtrack-Scrobbler | 1 | Kodi scrobbler for it |
| simon-eller/DisneyPlusExport2YamtrackImport | 1 | Disney+ GDPR export → CSV |
| dbeg/tautulli-yamtrack-exporter | 1 / Max8397/TvTime2Yamtrack | More converters |
| kyle-mckay/yamtrack-data-migrator | 3 | Generic CSV converter |
> Takeaway: people desperately move watch histories between services. An extension that writes to many backends removes this pain at the source.

## V. Multi-source scrobble servers (architecture references)
| Project | ★ | Notes |
|---|---|---|
| FoxxMD/multi-scrobbler | 1,184 | Multi-source→multi-client scrobbling server; excellent source/destination abstraction design to imitate |
| gabehf/Koito | 1,025 | Modern scrobbler UI accepting any custom ListenBrainz endpoint |
| simple-last-fm-scrobbler/sls | 559 | Android multi-service scrobbler (last.fm/libre.fm/LB) |
| lyarenei/jellyfin-plugin-listenbrainz | 214 | Server-side scrobbling pattern |
| metabrainz/listenbrainz-server / -android | 999/209 | Open scrobbling protocol reference |
| sentriz/gonic | 2,515 / epoupon/lms | Music servers w/ scrobble support |
| gioxx/trakt-multi-scrobbler | 0 | Map one Jellyfin → multiple Trakt accounts |

## W. iOS reading-app source ecosystems (more parser models)
| Project | ★ | Notes |
|---|---|---|
| Aidoku/Aidoku | 4,485 | Swift manga reader; sources are WASM plugins (Rust) |
| Aidoku-Community/sources | 565 | Community site parsers |
| Skittyblock/aidoku-community-sources | 696 | Legacy parsers |
| beer-psi/aidoku-ln-sources | 11 | Light-novel sources — novels again underserved |
| Nyora-Manga/nyora-ios + nyora-aidoku | 11+5 | WASM sources generated from Kotatsu definitions — cross-format parser compilation! |
| beer-psi/tachiyomi-aidoku-converter | 8 | Backup format converter |
| chiraitori/paperand | 7 | Paperback-style reader for Android |
| rintendo/tommys-extensions | 2 | Paperback sources |
> Takeaway: four parallel parser ecosystems exist (Keiyoushi/Kotatsu/Aidoku/Paperback). Our browser connector schema should be the *simplest* of them — and could later transpile from these.

## X. Manga library/collection managers (self-hosted side)
| Project | ★ | Notes |
|---|---|---|
| FabianRolfMatthiasNoll/MyMangaDB | 27 | Collection manager with MAL import + stats |
| TechnoBeceT/tsundoku | 0 | Manga/manhwa downloader → Komga CBZ |
| elfensky/aizoban | 0 | Writes ComicInfo.xml for Kavita/Komga |
| Rorqualx/Mugiwara-Kaizoku | 0 | Metadata from AniList/MangaDex/ComicVine |
| GeekyReaper/inkhound | 0 | Discovery→library automation |
| Quireware/curatarr | 0 | "arr for books/comics/manga" |
| KiranTheRam/mangarr / Kha-kis/manga-arr | 3+0 | Same space |
| dddinmx/MangaDock | 189 | Self-hosted lib syncing to Aidoku/Tachimanga/Mihon |
| multimccp00/MangaShelf | 0 | Pluggable import-source system |

## Y. Site-enhancement extensions for streaming (UX patterns to steal)
| Project | ★ | Notes |
|---|---|---|
| crunchy-labs/enhance-crunchyroll | 15 | Feature pack for a streaming site |
| JeremGamingYT/BetterCrunchyroll | 16 | Full redesign injection |
| Dragicafit/Crunchyroll-With-Better-Seasons | 14 | Season UX fix |
| roshinc/release-calendar-filter-for-crunchyroll | 14 | Simulcast calendar overlay |
| Gil-Goldshlager/MyCrunchyList | 7 | CR↔MAL search bridge |
| samuraiexx/roll_together | 63 / Dragicafit/Anime-Watch-Parties | 13 | Watch parties (sync across machines = progress detection proof) |
| ptkdev/chrome-extension-aspectratio219 | 39 | Multi-player DOM manipulation |
| Jpecamargo/pula | 5 | DOM-only intro skip across Netflix/Prime/Disney+/Max |
| NINIYOYYO/crunchyroll-bilingual-subtitles | 5 | AI subtitles |
| witalic/manga-fit-height | 0 | Per-site element picker for manga readers — useful selector-discovery UI idea |
| wassamz/tv-movie-ratings-injector | 0 | Title detection on arbitrary pages + rating injection — same detection primitive we need |
| yotamlevit/StreamScore | 0 | Ratings across Netflix/Disney+/AppleTV+/Prime |
| Purfview/IMDb-Scout-Mod | 577 | IMDb page → hundreds of external links (mature title-extraction code) |
| Kirlovon/Tape-Operator | 847 | Turns IMDB/TMDB/Letterboxd pages into players |
| Dazaike/nepu-enhance | 0 | Continue-watching + watchlist injection |

## Z. Stats/wrapped services (Pano-style charts references)
| Project | ★ | Notes |
|---|---|---|
| rr-/malgraph4 | 160 | Classic MAL statistics service |
| mayudev/anistats | 13 (+forks) | Extended AniList stats |
| Hugoae/AniStat | 1 | Graphs, heatmap, Wrapped |
| blekmus/next-anistats | 0 | Real-time AniList stats |
| AlanConstantino/anichart-clone etc. | – | Seasonal chart UIs |

## AA. Misc round-3 finds
| Project | ★ | Notes |
|---|---|---|
| NipahDevTeam/Nipah--Anime | 76 | Desktop: watch anime + read manga + track in one app — our content mix on desktop |
| jckli/mangaupdates-bot | (41) | Chapter notification bots keep recurring |
| podhound/podhound | 2 | Podcast progress sync server |
| da-troll/Podda | 0 | Podcast multi-user progress |
| ludovicadbn/kitazo-chrome-extension | 0 | TV Time data export ext — TV Time is another potential backend |
| huangxd-/ForwardWidgets | 248 | Douban/Trakt watchlist widgets — Douban = huge CN audience angle |
| niall133/film-bridge | 1 | Douban/Letterboxd/IMDb/TMDB cross-links MV3 |
| bbeesley/trakt-to-letterboxd | 131 / anoopsankar/Trakt2Letterboxd | 120 / jensb89/trakt---letterboxd-import | 108 / mtimkovich/plex2letterboxd | 103 / TobiasPankner/Letterboxd-to-IMDb | 148 | The Letterboxd migration-tool cluster — again, portability pain |
| screeny05/letterboxd-list-radarr | 517 | List→automation pipeline |

## BB. Round-3 takeaways
1. **Self-hosted tracker layer is mature** (Yamtrack 3.4k★, Watcharr, MediaTracker, Ryot) but none of them *capture* what you watch in the browser — they're manual-entry or media-server-integrated. A browser auto-capture extension can be the missing front-end for ALL of them (generic API destination).
2. **`FoxxMD/multi-scrobbler` is the best architectural reference** for our backend adapter layer — proven multi-source→multi-destination design.
3. **Four parser ecosystems** (Keiyoushi, Kotatsu, Aidoku-WASM, Paperback) confirm connector-driven architecture; Nyora even compiles Kotatsu defs → WASM. Interop is feasible.
4. **History-portability pain is enormous** (a dozen importer/exporter projects). Positioning: "never migrate your history again — we write everywhere as you consume."
5. **Title-detection primitives already ship in unrelated extensions** (ratings injectors, IMDb Scout Mod) — reusable extraction logic.
6. Potential extra backends discovered: Letterboxd, TV Time, Douban, MediaTracker, Watcharr, Yamtrack, Koito (custom ListenBrainz-style endpoints).

---

# Part 10 — Research Round 4 (~120 more projects)

New angles: CloudStream & streaming-aggregator ecosystems, Consumet API cluster, Hianime/zoro clones, KOReader progress-sync servers, NeoDB federated tracker, Goodreads/Hardcover extensions, VNDB visual novels, Discord Rich Presence for video.

## CC. Streaming-app plugin ecosystems (detection at scale, again)
| Project | ★ | Notes |
|---|---|---|
| recloudstream/cloudstream | 10,514 | Android streamer; plugins are per-site JS/Kotlin providers |
| recloudstream/cs-repos | 516 | Plugin repo index |
| akashdh11/skystream | 514 | Cross-platform client w/ custom JS runtime for plugins |
| phisher98/cloudstream-extensions-phisher | 490 / hexated 390 / Jacekun 194 | Provider repos — dozens of sites each |
| ErickLimaS/anime-website | 329 | Next.js watch anime + **read manga** + comments (AniList+Consumet) — browser cousin of our content mix |
| wearrrrr/HaiKei | 136 / benjoquilario/animehi-stream | 127 / kuronekony4n/astream | 117 | AniList-integrated streaming sites |
| sulvii/elyzen | 86 | Rewrite in progress |
| uwumilabs/react-native-consumet | 12 / prince-ao/consumet-api | 11 / eatmynerds/consumet.rs | 10 | Consumet API wrappers |
> Takeaway: the pirate-streaming world standardized on **Consumet-style unified APIs** (one endpoint → many providers). A future v2 could consume the same abstraction instead of writing raw site connectors for sketchy sites.

## DD. Hianime/zoro cluster + list-transfer demand
| Project | ★ | Notes |
|---|---|---|
| abdxdev/hianime-to-myanimelist | 18 | Web app transferring HiAnime lists → MAL — users build lists on piracy sites and need migration! Auto-scrobbling removes this entirely |
| PacaHat/Anipaca | 86 / SailorSammyy/zoro.to-clone | 54 / fiskryeziu/zoroClone | 52 | Clone sites |
| ryanwtf87/hianime-api | 37 / WalterWhite69 APIs | Scraping APIs |
| JulzOhern/Gogoanime-and-Hianime-proxy | 36 | CORS proxy pattern |
| yahyaMomin/watanuki | 23 | Modern React player UI |
| ewgsta/weeb-cli | 49 | CLI anime watching |
| SiroxCW/Jellyfin-AniWorld-Downloader | 36 | Jellyintegrated downloader |

## EE. Reading-progress sync servers & e-reader ecosystem (KOReader)
A whole subculture of progress-sync infrastructure exists for books — patterns directly reusable:
| Project | ★ | Notes |
|---|---|---|
| dani84bs/AnnotationSync.koplugin | 167 | Highlights/notes/precise progress sync |
| Sudashiii/Sake | 87 | Self-hosted ebook library w/ KOSync + notes |
| nperez0111/koreader-sync | 49 / pborzenkov/koreader-syncd | 14 / lzyor/kosync | 23 / hanke0 | 1 | Multiple sync-server impls (the KOSync protocol!) |
| J-Lich/abs-kosync-bridge | 67 | Bridges audiobook ↔ text reading progress across formats |
| neodb-social/neodb.koplugin | 4 | Marks/ratings/progress/notes → NeoDB |
| Eernie/komga.koplugin | 2 | CBZ comics progress ⇄ Komga bi-directional |
| gustjose/sidekick.koplugin | 4 | Offline-first progress via Syncthing sidecars — local-first pattern |
| FoxWilder/Koreader-Sync-View | 2 | Sync + family dashboard |
| 19jm81/koreader-obsidian-sync | 6 | Progress → Markdown vault |
| Shelfwright/shelfwright | 19 | Desktop library automation |

## FF. NeoDB / Douban federated tracking ecosystem (huge CN market)
| Project | ★ | Notes |
|---|---|---|
| heddxh/NeoDB-You | 120 | Native Android NeoDB client |
| Piecelet/neodb-app (+public-api) | 84+3 | SwiftUI client + public API schema |
| bambooom/douban-backup | 168 | Douban → Notion/NeoDB sync |
| mohammadrafigh/NeoComment | 32 | Friendly client |
| EuDs63/steam2record | 6 | Steam playtime → NeoDB/Bangumi import — cross-domain ingestion precedent |
| Lincest/neodb-notion-sync | 3 / DayuGuo WordPress integration | 21 | Export targets |
| xytangme/neodb-mcp | 3 | MCP server for NeoDB |
> Takeaway: NeoDB is an open federated tracker covering books/movies/music/games with a real API — an ideal open backend to add alongside Trakt/AniList. Also unlocks Chinese-market positioning (Douban refugees).

## GG. Book-tracking extensions & Hardcover ecosystem (books = adjacent expansion)
| Project | ★ | Notes |
|---|---|---|
| laxyapahuja/bunken | 825 | Goodreads → ebooks ext (proves big audience on book pages) |
| NubPlayz/GoodLib-Zlib | 386 | Same pattern |
| rhollister/goodreads | 91 | Library availability injection |
| aliceinwaterdeep/obsidian-hardcover | 43 | Hardcover → Obsidian sync |
| ThorbenWoelk/hardcover.cli | 2 | GraphQL API CLI — Hardcover has a modern API, candidate backend |
| wyrdsoth/Index-Core | 2 | "Unify anime, manga, books, movies, TV" Android lib — same vision statement as ours |
| titandwave/Obsidian-MoonSync | 6 | Reader-app progress → Obsidian/Hardcover |
| ~15 small Goodreads button/link extensions | – | Title-extraction on book pages is trivial and proven |

## HH. Visual novel tracking (bonus niche, nobody's browser-side)
| Project | ★ | Notes |
|---|---|---|
| enotan/kakera | 44 | VN tracker+launcher |
| JiZPaper/PaperVN-Localizations | 4 | VNDB iOS client |
| Rukeh/VnManager | 1 / ZeeshanAlAbedin/vn-tracker-react | 1 | VNDB-based trackers |
| snxwss/tsundoku-releases | 0 | Windows VN launcher w/ playtime via VNDB |
> VNDB integration would make us the only extension covering VNs too. Cheap add-on later (web-based VN readers exist).

## II. Video Discord Rich Presence (mature pattern, Pano-parity confirmed)
| Project | ★ | Notes |
|---|---|---|
| phin05/discord-rich-presence-plex | 433 | Biggest Plex RPC |
| afonsojramos/discrakt | 223 | Trakt→Discord RPC (Rust) — pairs perfectly with our Trakt scrobbles |
| Ombrelin/plex-rich-presence | 205 / EthanC/Perplex | 87 | Desktop RPC apps |
| MediaStatus (redbaron2k7) | 3 | Jellyfin/Plex multi-user activity RPC |
| Dyvinia/PlexampRPC | 91 | Music-specific handling |

## JJ. Misc round-4 finds
| Project | ★ | Notes |
|---|---|---|
| jellyfin/jellyfin-plugin-anilist | 89 | Official AniList metadata provider |
| Dingmatt/AMSA | 272 | Plex anime agent (TVDB+AniDB) — season/episode mapping logic reference |
| TanteiBot/Tantei | 9 | Discord bot auto-posting from MAL/Shiki/AL user lists |
| Abdullah-Mehdi/Asterism | 1 | AL activity→Discord embeds |
| ichuksokoh/LazyTracker / muazrom/manga-tracker / dadap26 (Google Sheets DB!) / Kingdolu/MangaTracker | 0-ish | More manhua/manhwa trackers; Google-Sheets-as-backend is a fun zero-infra option |
| sheepzh/time-tracker-4-browser | 974 | Browser time-tracking ext (974★) — MV3 architecture reference for background stats |
| Stigmatoz/web-activity-time-tracker | 859 | Same space |
| wakatime/browser-wakatime | 486 | Activity capture ext architecture |
| ganigeorgiev/hide-ratings-extension | 19 | Injects into IMDB/Goodreads/MAL/Letterboxd pages — multi-site DOM patterns |
| Preston-Robertson/Game-N-Watch | 0 | Multi-source (Steam/TVMaze/AL) Discord tracker |

## KK. Round-4 takeaways
1. **KOSync protocol** = existing standard for reading-progress sync with multiple independent server impls. Supporting KOSync-compatible endpoints would instantly plug us into the entire e-reader ecosystem (KOReader, Kindle via plugins).
2. **NeoDB** is the best fully-open tracking backend discovered: federated, API-first, covers all media types. Add it early.
3. **Piracy-site users migrate lists manually** (hianime-to-MAL exists because of this). Our auto-scrobble kills that workflow need — strong marketing angle for that demographic.
4. **CloudStream/Consumet prove JS-plugin runtimes work** in production at massive scale (10.5k★). If we ever need dynamic connectors beyond static manifests, that's the validated path.
5. **Hardcover + VNDB** are modern, API-friendly backends for books/VNs — differentiators no competitor covers.
6. `discrakt` + our scrobbler = complete Pano-parity story (scrobble + rich presence) for video content.

### Updated total project count reviewed: ~480+

---
*Raw search outputs preserved at `_ref/results1.txt` … `_ref/results37.txt`. Reference clones at `_ref/pano-scrobbler/`.*
