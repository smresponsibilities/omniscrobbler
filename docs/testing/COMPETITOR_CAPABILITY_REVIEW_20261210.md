# Competitor capability review — 2026-12-10

Evidence levels: **D** = upstream documentation, **S** = upstream source or versioned project artifact reviewed, **I** = installed behavior tested. This review contains D/S evidence only; no competitor installations, benchmark claims, or provider writes. Features not mentioned below are unknown, not absent.

| Project | Evidence | Relevant capability | OmniScrobbler decision |
| --- | --- | --- | --- |
| [Pano Scrobbler](https://kawaiidango.github.io/pano-scrobbler/) | D | Editable scrobbles and metadata correction, notification controls | Prioritize reversible source-to-canonical mapping and explicit correction, not more providers first. |
| [Web Scrobbler](https://github.com/web-scrobbler/web-scrobbler) | D/S | Site-specific connectors, metadata extraction, independent delivery integrations | Extend existing fixture harness with connector-specific expectations; avoid site-specific code without regressions. |
| [MAL-Sync](https://github.com/MALSync/MALSync/blob/master/pages.md) | S | Site capability matrix and anime/manga integrations | Treat numbered, fractional, special and translated releases as separate test categories. Distinguish local occurrence from provider chapter projection. |
| [Trackma](https://github.com/z411/trackma) | D | Player detection and anime list synchronization | Keep native observation and remote writes separately authorized. |
| [Taiga](https://github.com/erengy/taiga) / [Anitomy](https://github.com/erengy/anitomy) | D/S | Filename recognition and anime episode identification | Improve provenance and resolution confidence before automatically modifying list state. |
| [Shoko](https://github.com/ShokoAnime/ShokoServer) | D/S | Local anime library, file/episode mapping | Avoid conflating an item, a release, and a provider projection. |
| [Universal Trakt Scrobbler](https://github.com/trakt-tools/universal-trakt-scrobbler) | D | Per-site integration and Trakt lifecycle | Preserve operation-specific support and distinguish playback observation from remote completion. |
| [ListenBrainz submission contract](https://listenbrainz.readthedocs.io/en/latest/users/json.html) | D | Separate playing_now and persistent listen payloads | Do not convert preview/now-playing evidence into a completed listen. |
| [Multi Scrobbler](https://github.com/FoxxMD/multi-scrobbler) | D | Multiple sources and destinations | Build on existing durable queue, provider receipt and independent authorization contracts. |

## Selected priorities

1. **P0 capture accuracy:** Reject malformed counters, empty reader shells, and scroll outside the reading surface (implemented in this PR; fixture/live results tracked separately). Investigate page-coverage evidence, rapid scroll, last-page direct arrival and reader hydration before changing completion semantics.
2. **P0 reliable test identity:** Use the developer lab in PR #53; no production diagnostic endpoints or mock credentials. Extend existing browser fixtures and transport redirection rather than adding a second framework.
3. **P1 manga occurrence vs destination identity:** MangaDex release UUID is a source identity, not a provider-level chapter identity. Existing arbitration suppresses concurrent matching sources within a lease; it does not settle translated-release deduplication or legitimate deliberate rereads. Require explicit local reread, receipt-aware provider behavior and preview when mapping is ambiguous. No fractional rounding.
4. **P1 developer capture inspector:** opt-in, bounded, redacted stage codes; no tokens or raw DOM. Show permission, readiness, observation, dwell, arbitration, mapping and delivery stages. No mutation path.
5. **P1 persistent corrections:** First inspect existing local identity graph, mapping, correction, journal and receipt contracts. Add reversible, scoped user rules only where missing.
6. **P2 native sources:** Linux MPRIS, Playnite and Firefox Android are acceptance gates, not verified coverage. Windows GSMTC recorder remains implemented.

Source references for testing: [Chrome extension E2E](https://developer.chrome.com/docs/extensions/how-to/test/end-to-end-testing), [Playwright extension testing](https://playwright.dev/docs/chrome-extensions), [Web Scrobbler connector development](https://github.com/web-scrobbler/web-scrobbler/wiki/Connectors-development). Existing fixture delivery is synthetic, not real provider acceptance.

This is a targeted capability review, not a full feature census or an installed comparative evaluation.
