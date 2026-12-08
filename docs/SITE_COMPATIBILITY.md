# Site compatibility and verification

This inventory describes all 183 opt-in catalog entries, not 183 live-certified websites. The permission and catalog rendering suites exercise the entries against simulated registration or isolated browser fixtures. A grant alone says nothing about extraction quality, player compatibility or completion.

## Tracking versus recording

- A durable local Started entry is recorded after a recognized reader/player is detected. Completion of that same occurrence uses the configured consumption safeguards (default video 80% plus observed playback; reading 90% and 30 seconds of active dwell). Changing chapters alone never marks a chapter complete.
- Started records are excluded from completed-activity statistics and provider delivery. Incomplete starts are retained in local backups and marked in exports, but skipped by append-only encrypted history sync until completed.
- Trakt writes watched history; AniList and MAL advance completed unit counts. Never translate a playback-start observation into those remote completion writes.
- Dedicated adapter means site-specific code exists, not a current live pass. Best-effort detection may fail on unexpected layouts, cross-origin embedded players, DRM-managed players, canvas readers, paywalls, or region/account restrictions. No bypass is attempted.
- Book catalog metadata is not reading evidence. A description or review cannot mark a book read.

## Catalog inventory

Evidence is deliberately marked unverified for the current build. Earlier observations are from the owner's isolated [E4 evidence branch](https://github.com/smresponsibilities/omniscrobbler/tree/evidence/e4-dom-snapshots), commit e9c85be; those observations do not certify this revision. A successful synthetic test is not a live-site pass.

### Video platforms

| Site | Detection | Live evidence |
| --- | --- | --- |
| YouTube | Dedicated adapter | Earlier headed Chrome playback and replay captured; pause/close retest outstanding. |
| Vimeo | Best-effort detection | Not live-certified |
| Dailymotion | Best-effort detection | Not live-certified |
| Internet Archive | Best-effort detection | Not live-certified |
| Bilibili | Best-effort detection | Not live-certified |
| Crackle | Best-effort detection | Not live-certified |
| Kick | Best-effort detection | Not live-certified |
| TikTok | Best-effort detection | Not live-certified |
| Twitch | Best-effort detection | Not live-certified |
| Rutube | Best-effort detection | Not live-certified |
| Odysee | Best-effort detection | Not live-certified |
| Niconico | Best-effort detection | Not live-certified |
| Facebook | Best-effort detection | Not live-certified |
| Rumble | Best-effort detection | Not live-certified |
| TED | Best-effort detection | Not live-certified |
| Coursera | Best-effort detection | Not live-certified |
| Udemy | Best-effort detection | Not live-certified |
| Khan Academy | Best-effort detection | Not live-certified |
| Coub | Best-effort detection | Not live-certified |
| Brighteon | Best-effort detection | Not live-certified |
| X | Best-effort detection | Not live-certified |
| Instagram | Best-effort detection | Not live-certified |
| VK | Best-effort detection | Not live-certified |
| Odnoklassniki | Best-effort detection | Not live-certified |
| Kuaishou | Best-effort detection | Not live-certified |
| iQIYI | Best-effort detection | Not live-certified |
| Youku | Best-effort detection | Not live-certified |
| Mango TV | Best-effort detection | Not live-certified |

### Movies & TV

| Site | Detection | Live evidence |
| --- | --- | --- |
| Netflix | Dedicated adapter | Not live-certified |
| Amazon Prime Video | Dedicated adapter | Not live-certified |
| Disney+ | Dedicated adapter | Not live-certified |
| Max | Dedicated adapter | Not live-certified |
| Hulu | Best-effort detection | Not live-certified |
| Apple TV+ | Best-effort detection | Not live-certified |
| Paramount+ | Best-effort detection | Not live-certified |
| Peacock | Best-effort detection | Not live-certified |
| Tubi | Dedicated adapter | Not live-certified |
| Pluto TV | Dedicated adapter | Not live-certified |
| Plex | Dedicated adapter | Not live-certified |
| MUBI | Best-effort detection | Not live-certified |
| Shudder | Best-effort detection | Not live-certified |
| Kanopy | Best-effort detection | Not live-certified |
| Rakuten Viki | Best-effort detection | Not live-certified |
| YesMovies | Best-effort detection | Not live-certified |
| FMovies | Best-effort detection | Not live-certified |
| FlixHQ | Best-effort detection | Not live-certified |
| Acorn TV | Best-effort detection | Not live-certified |
| AMC+ | Best-effort detection | Not live-certified |
| BritBox | Best-effort detection | Not live-certified |
| The Criterion Channel | Best-effort detection | Not live-certified |
| Hoopla | Best-effort detection | Not live-certified |
| The Roku Channel | Best-effort detection | Not live-certified |
| Starz | Best-effort detection | Not live-certified |
| Vudu | Best-effort detection | Not live-certified |
| Fubo | Best-effort detection | Not live-certified |
| Sling TV | Best-effort detection | Not live-certified |
| ViX | Best-effort detection | Not live-certified |
| Curiosity Stream | Best-effort detection | Not live-certified |
| PBS | Best-effort detection | Not live-certified |
| MHz Choice | Best-effort detection | Not live-certified |
| Topic | Best-effort detection | Not live-certified |
| HISTORY Vault | Best-effort detection | Not live-certified |
| DIRECTV | Best-effort detection | Not live-certified |
| CBS | Best-effort detection | Not live-certified |
| ABC | Best-effort detection | Not live-certified |
| NBC | Best-effort detection | Not live-certified |
| FOX | Best-effort detection | Not live-certified |
| The CW | Best-effort detection | Not live-certified |
| MGM+ | Best-effort detection | Not live-certified |
| Samsung TV Plus | Best-effort detection | Not live-certified |
| Frndly TV | Best-effort detection | Not live-certified |
| Tastemade | Best-effort detection | Not live-certified |
| Fandor | Best-effort detection | Not live-certified |
| SonyLIV | Best-effort detection | Not live-certified |
| Disney+ Hotstar | Best-effort detection | Not live-certified |
| ZEE5 | Best-effort detection | Not live-certified |
| MX Player | Best-effort detection | Not live-certified |
| JioCinema | Best-effort detection | Not live-certified |
| Viaplay | Best-effort detection | Not live-certified |
| MTV | Best-effort detection | Not live-certified |
| Discovery | Best-effort detection | Not live-certified |
| Comedy Central | Best-effort detection | Not live-certified |
| HISTORY | Best-effort detection | Not live-certified |
| TVer | Best-effort detection | Not live-certified |
| Rakuten TV | Best-effort detection | Not live-certified |
| Univision | Best-effort detection | Not live-certified |
| Telemundo | Best-effort detection | Not live-certified |
| Cartoon Network | Best-effort detection | Not live-certified |
| Nickelodeon | Best-effort detection | Not live-certified |

### Anime

| Site | Detection | Live evidence |
| --- | --- | --- |
| Crunchyroll | Dedicated adapter | Not live-certified |
| HIDIVE | Best-effort detection | Not live-certified |
| AnimePahe | Best-effort detection | Not live-certified |
| AnimeFLV | Best-effort detection | Not live-certified |
| AniWave | Best-effort detection | Not live-certified |
| HiAnime | Best-effort detection | Not live-certified |
| RetroCrush | Best-effort detection | Not live-certified |
| AsianCrush | Best-effort detection | Not live-certified |
| Gogoanime | Best-effort detection | Not live-certified |
| OtakuDesu | Best-effort detection | Not live-certified |
| AnimeGG | Best-effort detection | Not live-certified |
| AnimeSaturn | Best-effort detection | Not live-certified |
| ABEMA | Best-effort detection | Not live-certified |
| GYAO! | Best-effort detection | Not live-certified |
| d Anime Store | Best-effort detection | Not live-certified |

### Manga & Manhwa

| Site | Detection | Live evidence |
| --- | --- | --- |
| MangaDex | Dedicated adapter | Earlier numbered chapter captured; oneshot regression and current paged reader need retest. |
| Bato.to | Dedicated adapter | Not live-certified |
| Asura Scans | Dedicated adapter | Not live-certified |
| Toonily | Dedicated adapter | Not live-certified |
| MANGA Plus | Best-effort detection | Not live-certified |
| VIZ Media | Best-effort detection | Not live-certified |
| Mangamo | Best-effort detection | Not live-certified |
| BOOK WALKER | Best-effort detection | Not live-certified |
| COMICK | Best-effort detection | Not live-certified |
| MangaBuddy | Best-effort detection | Not live-certified |
| MangaGo | Best-effort detection | Not live-certified |
| MangaKakalot | Best-effort detection | Not live-certified |
| MangaPill | Best-effort detection | Not live-certified |
| MangaTown | Best-effort detection | Not live-certified |
| K Manga | Best-effort detection | Not live-certified |
| Azuki | Best-effort detection | Not live-certified |
| MangaFire | Best-effort detection | Not live-certified |
| MangaHub | Best-effort detection | Not live-certified |
| MangaBat | Best-effort detection | Not live-certified |
| ManhuaPlus | Best-effort detection | Not live-certified |
| MangaIro | Best-effort detection | Not live-certified |

### Webtoons

| Site | Detection | Live evidence |
| --- | --- | --- |
| Webtoons | Dedicated adapter | Earlier error pages rejected; genuine episode not verified. |
| Tapas | Best-effort detection | Not live-certified |
| Naver Webtoon | Best-effort detection | Not live-certified |
| Comico | Best-effort detection | Not live-certified |
| Bilibili Comics | Best-effort detection | Not live-certified |
| Lezhin Comics | Best-effort detection | Not live-certified |
| Manta | Best-effort detection | Not live-certified |
| Pocket Comics | Best-effort detection | Not live-certified |
| Tappytoon | Best-effort detection | Not live-certified |
| Toomics | Best-effort detection | Not live-certified |
| Netcomics | Best-effort detection | Not live-certified |
| Piccoma | Best-effort detection | Not live-certified |
| Delitoon | Best-effort detection | Not live-certified |
| Webtoon XYZ | Best-effort detection | Not live-certified |
| Kakao Page | Best-effort detection | Not live-certified |
| RIDIBOOKS | Best-effort detection | Not live-certified |
| Toptoon | Best-effort detection | Not live-certified |

### Books & Web Novels

| Site | Detection | Live evidence |
| --- | --- | --- |
| Archive of Our Own | Dedicated adapter | Not live-certified |
| Royal Road | Dedicated adapter | Earlier chapter captured; current reader guard needs retest. |
| WebNovel | Best-effort detection | Not live-certified |
| Goodreads | Metadata only unless reader evidence exists | Not live-certified |
| The StoryGraph | Metadata only unless reader evidence exists | Not live-certified |
| Open Library | Metadata only unless reader evidence exists | Not live-certified |
| Hardcover | Metadata only unless reader evidence exists | Not live-certified |
| LibraryThing | Metadata only unless reader evidence exists | Not live-certified |
| BookBub | Metadata only unless reader evidence exists | Not live-certified |
| FanFiction.net | Best-effort detection | Not live-certified |
| FictionPress | Best-effort detection | Not live-certified |
| Inkitt | Best-effort detection | Not live-certified |
| Kakuyomu | Best-effort detection | Not live-certified |
| Light Novel World | Best-effort detection | Not live-certified |
| Scribble Hub | Best-effort detection | Not live-certified |
| Shōsetsuka ni Narō | Best-effort detection | Not live-certified |
| Wattpad | Best-effort detection | Not live-certified |
| Wuxiaworld | Best-effort detection | Not live-certified |
| SpaceBattles | Best-effort detection | Not live-certified |
| Sufficient Velocity | Best-effort detection | Not live-certified |
| Quotev | Best-effort detection | Not live-certified |
| Alphapolis | Best-effort detection | Not live-certified |
| NovelFull | Best-effort detection | Not live-certified |
| ReadNovelFull | Best-effort detection | Not live-certified |
| Ranobes | Best-effort detection | Not live-certified |
| Spirit Fanfiction | Best-effort detection | Not live-certified |
| NovelHall | Best-effort detection | Not live-certified |
| Munpia | Best-effort detection | Not live-certified |
| Fimfiction | Best-effort detection | Not live-certified |
| Scribd | Best-effort detection | Not live-certified |
| J-Novel Club | Best-effort detection | Not live-certified |
| Light Novel Pub | Best-effort detection | Not live-certified |
| NovelCool | Best-effort detection | Not live-certified |
| Google Books | Best-effort detection | Not live-certified |
| ManyBooks | Best-effort detection | Not live-certified |
| Smashwords | Best-effort detection | Not live-certified |
| Standard Ebooks | Best-effort detection | Not live-certified |
| Rakuten Kobo | Best-effort detection | Not live-certified |
| Project Gutenberg | Best-effort detection | Not live-certified |
| GoodNovel | Best-effort detection | Not live-certified |
| Dreame | Best-effort detection | Not live-certified |

## Acceptance record for a live test

Record exact commit, browser version, site and operation (play, pause, resume, end, chapter transition, blocked or error page), detected title/kind/unit, progress evidence, occurrence ID and resulting local status. Record permission grants, tracking intent and registered scripts separately. A blocked site must remain blocked/unverified; substitute an accessible legal representative, not a fabricated pass. No provider mutation without explicit user authorization.

## P0 consumption safety follow-up

- Dedicated YouTube watch/shorts/live routes with stable IDs and real active player evidence can create local Started history for videos of 5 seconds or longer and recognized infinite-duration streams. The configured minimum duration still governs completed delivery. Unknown short generic players and clips under 5 seconds remain excluded. This is deliberately conservative; short-video recognition across other sites and unmarked pre-roll ads still need live evidence.
- Generic readers and book-template runtime use visible reader-container geometry rather than entire-document scroll. Missing, offscreen or unmeasurable reader surfaces do not start active reading. Explicit chapter markers are required rather than guessing from numeric work IDs. Special/fractional units remain local when a provider cannot represent them exactly.
- Hardcover and NeoDB do not infer whole-book completion from chapter-local progress. Existing completed status is preserved. KOReader/KOSync requires an explicit document fraction for each mapped native position (a `percentages` object alongside `positions`); legacy mappings are retained but delivery fails safely until updated. No automatic estimation from chapter scroll.
- Live external-site certification remains outstanding. Fixture tests and CI do not prove that every listed website works.
