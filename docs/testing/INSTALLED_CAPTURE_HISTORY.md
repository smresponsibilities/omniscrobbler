# Installed capture and History UX

The [capture and public playback workflow](../../.github/workflows/capture-history.yml) tests the unmodified Chromium MV3 build on hosted Linux. The test checks served asset bytes against the build stamp before accepting any product result.

| Lane | Required evidence | Result boundary |
| --- | --- | --- |
| Deterministic loopback | Fresh profile starts without access. After provisioning the browser grant, keyboard input in the real Sites form enables tracking. A real local video produces one Started entry; History distinguishes it from completed entries and preserves it on reload. Desktop light and narrow dark History show no horizontal overflow or serious/critical automated accessibility violations. Keyboard revocation removes the actual grant and content script registration without losing History. No destination calls. | Always fails on a missing or failing assertion. |
| Public W3C demo | The same user journey uses [W3C's HTML5 media events demo](https://www.w3.org/2010/05/video/mediaevents.html) and its public Sintel trailer. The live profile lowers the duration threshold to 30 seconds through the real Preferences form; the offline lane tests the default 60 seconds. No login, media extraction, entitlement testing, remote history or provider account writes. | A preflight navigation failure, changed public demo, or stalled/unavailable decoder is recorded as UNAVAILABLE, not PASS. A product assertion after the player advances still fails CI. |

The lanes have separate disposable profiles and evidence directories. Browser grant provisioning is only test setup, not evidence for native browser permission dialogs. No support claim for streaming platforms, signed store artifacts, Firefox capture over public sites, or WCAG conformance follows from the receipts. Existing production Firefox UI and native OS workflows remain separate.
