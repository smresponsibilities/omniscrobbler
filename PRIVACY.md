# Privacy Policy — Content Scrobbler

**Effective date:** August 2025

Content Scrobbler is a browser extension built on the MV3 specification. This policy explains what data we collect, how it is used, and why we need each permission.

---

## What we collect

**No data leaves your browser.** Your watch and read history lives entirely on your device unless you explicitly choose to sync it.

- **Local storage only.** Every scrobble event is stored locally in `browser.storage.local` on your machine. No data is transmitted to any server by default.
- **No telemetry.** We do not collect usage statistics, crash reports, or any diagnostic data.
- **No analytics.** No third-party analytics services are integrated.
- **No account requirement.** You can use every feature — watching, reading, history, export — without creating an account or signing in to anything.

---

## When data leaves your browser

Data leaves your browser **only** when you explicitly connect a tracking service you choose. In that case, a direct HTTPS request is made from your browser to the tracking service you connected — we are not an intermediary.

- **Backend adapters** (Trakt, AniList, Simkl, MyAnimeList, Kitsu, NeoDB, webhook) make direct requests to their respective APIs using tokens you provide.
- No scrobble data is stored on our servers. No proxy is involved.
- Tokens are stored only in `browser.storage.local` on your device, encrypted by the browser's storage mechanism.

---

## Why we need each permission

### `storage`
Required to persist your scrobble queue, history, settings, and backend connection tokens locally. Without this, the extension cannot function at all — every scrobble is queued locally and delivered later.

### `alarms`
Required to drain the offline scrobble queue on a schedule. When the extension is offline or the service worker was killed, `alarms` wake it up to retry delivery. This is the only way to guarantee no scrobbles are lost.

### `scripting`
Required for dynamic content script injection. Unlike extensions that declare `<all_urls>` in the manifest, Content Scrobbler requests site access one origin at a time through `optional_host_permissions`. When you grant access to a site, `scripting` is used to inject the connector into that specific origin only.

### `identity`
Required for OAuth authentication flows with AniList, Simkl, MyAnimeList, and NeoDB. The `identity` API handles the redirect-based authorization flow securely, without exposing tokens to web pages.

---

## Optional host permissions

The extension declares `optional_host_permissions: ['*://*/*']`. This is a wildcard that allows `permissions.request` to grant access to any single origin. A freshly installed extension holds **zero** granted host permissions. No site is accessed without your explicit permission.

---

## Data retention

Scrobble events are stored locally indefinitely. You can export your full history as JSON and import it on another device at any time. History is capped at 5,000 entries by default. You can clear it anytime from the options page.

---

## Third-party services

When you connect a backend, you interact directly with that service's API. Content Scrobbler does not have access to your login credentials for any service — OAuth tokens are handled exclusively by the browser's identity API or the backend's own authorization flow.

| Service | OAuth flow | Data sent |
|---------|-----------|-----------|
| Trakt | Device code | Scrobble events only |
| AniList | OAuth via `identity` | Scrobble events only |
| Simkl | OAuth | Scrobble events only |
| MyAnimeList | OAuth with PKCE | Scrobble events only |
| Kitsu | Password grant | Scrobble events only (credentials never stored) |
| NeoDB | OAuth OOB | Scrobble events only |
| Webhook | POST JSON | Scrobble events only |

---

## Contact

This extension is open source under the GPL-3.0 license. Source code is available at the project repository. You can review the code to verify that no data is transmitted without your explicit consent.