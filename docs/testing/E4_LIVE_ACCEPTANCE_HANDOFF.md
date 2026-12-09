# E4 focused live acceptance handoff

The last fully green automated candidate is 3fcfe0be920d3e1b3b23b628e60504e95b27536c.
Main CI 48380233692: 2164 tests, 145 files; browser 48380233203; release audit
48380233204; Trakt 48380233249. Evidence branch at d0e5ff3efcf5c8b5c3ff5628b65b5999733170c4,
report e4-dom/pr44-4/E4_SIGNOFF_REPORT.md. These are historical exact-SHA results, not a
certificate for a newer commit. Read the actual current PR #44 head before starting.

## Preconditions (do not skip)

- Use one operator, one dedicated browser profile, no other automation controlled by you.
- If RAM is near exhaustion, stop your own heavy processes or use another machine. Do not
  terminate unrelated processes or remove their locks. Do not run build/tests concurrently
  with live browser tests. Switch to ordinary manual interaction if CDP hangs.
- Build an unmodified production artifact at the selected SHA. Record loaded unpacked
  directory, served chunk filename/hash, browser version, extension ID and source SHA.
  The Chrome folder picker may reopen the previous directory: navigate into the correct
  folder before selecting it, then reload the extension and reopen the tab.
- Native permission prompts require real operator approval. Verify the exact grant and
  registration from the extension Options DevTools console, not a website console:

  ```js
  await chrome.permissions.contains({ origins: ['https://mangadex.org/*'] })
  (await chrome.scripting.getRegisteredContentScripts()).filter(
    s => s.matches?.some(p => p.includes('mangadex.org'))
  )
  ```

  Run separately. First must return true, second must show the registered script.
  If false/empty, stop and complete the native grant before navigating. Do not edit
  Secure Preferences or call a mutation to fake approval. Do not bypass browser verification.

## A. MangaDex: manual, no CDP required

1. Open the approved test series on MangaDex in the foreground; complete ordinary site
   verification yourself if permitted. If it cannot be completed, mark BLOCKED.
2. Click the oneshot chapter in the actual series UI. Record URL, title, timestamp and
   screenshot only after real reader content appears.
3. In the website's DevTools console inspect counts (do not capture page contents):

   ```js
   ({
     visible: document.visibilityState,
     series: !!document.querySelector('.md--reader-header .reader--header-manga'),
     chapter: !!document.querySelector('.md--reader-header .reader--meta.chapter'),
     images: document.querySelectorAll('.md--reader-pages .md--page img[src]').length,
     toast: !!document.getElementById('omniscrobbler-toast-root')
   })
   ```

4. In the extension's isolated content-script execution context, check
   `globalThis.__omniscrobbler_started__ === true`. Do not mistake the page world
   for the isolated world. Do not inject fabricated heartbeat or ledger data.
5. Close DevTools, keep the reader foreground for at least three 10-second heartbeat
   intervals, turn pages naturally, then inspect History and the inspector. Record
   full occurrence ID, actual progress, and status. A hidden tab or loading shell is
   not positive evidence. No toast alone is not proof of capture failure.
6. Repeat direct chapter navigation in a new tab, reload, and a numbered chapter.
   Check chapter/page transitions and completion after the configured dwell threshold.
7. Only diagnose a code regression if correct build, grant, registration, visible
   hydrated reader and sufficient elapsed time are established. Record which of
   injection, extraction, worker validation, arbitration, tracker or ledger failed.
   If preconditions fail, record BLOCKED and stop repeating identical attempts.

## B. Windows recorder and actual-file import

Use Windows PowerShell 5.1, Windows Media Player, a tagged audio file at least 3 minutes
long, and a unique new output filename. VLC exposed no GSMTC session in this environment.

```powershell
$out = Join-Path $PWD (".output\e4-evidence\gsmtc-" + [guid]::NewGuid() + ".jsonl")
.\tools\native-media-gsmtc.ps1 -App 'Microsoft.ZuneMusic_8wekyb3d8bbwe!Microsoft.ZuneMusic' -Output $out -Minutes 3 -AllowCapture
```

Confirm the exact current AUMID before running; substitute if needed. Ensure the output
directory exists. In another terminal observe only the generated file:
`Get-Content -LiteralPath $out -Wait` (use the same resolved output path).
Start playback before starting the recorder, obtain several valid rows, close only
the selected player, note UTC time, reopen and play within 15 seconds, and observe new
rows with timestamps after relaunch. Record warnings and the recovery message. Repeat
with absence longer than 30 seconds; verify it stops without silently switching apps.
Do not reuse output filenames. Initial capture is already verified; reacquisition is not.

Import can be tested independently without repeating capture. Download the existing
synthetic tagged file from evidence branch e4-dom/pr44-4/native-gsmtc-tagged.jsonl or use
the fresh output. Verify the input has four rows if using the saved file. In Options >
Journal expand "Native media observations · Windows / Linux pilot", select JSONL, check
preview, import, reload, verify persistence, select the same file and check zero new
rows/disabled import. Verify History and provider queue unchanged. Capture screenshots.
Test empty JSONL, invalid rows and conflict rejection separately. No real provider writes.

## C. Remaining live matrix

| Case | Current baseline | Required live outcome |
| --- | --- | --- |
| MangaDex | Synthetic SPA and unit green | Real permitted SPA/direct reading, stable ID, numbered and oneshot |
| Native file import | Installed Chromium fixture green | Import actual tagged JSONL and repeat with zero new |
| GSMTC | Initial real capture green | Reacquire same source within bounded window |
| Popup/History | Labels unit covered | Started, Local, Processing from actual records |
| Webtoons | Fixtures green | Real accessible episode, error page rejected |
| Video/anime | Fixture/partial live | Accessible supported site, playback/episode lifecycle |
| Multi-tab | Native audible fixture green | Same-source concurrent tabs suppressed; explicit replay distinct |
| YTM | Implemented, unit covered | Qualified real audible track, mute/seek/ad/repeat boundaries |
| Music delivery | Manual + both automatic modes implemented | Actual UI ownership, revoke/stop/expiry, no unauthorized writes |
| Real providers | Fixture transport green | Approved test account reads and explicitly authorized mutations only |
| E4.1/E4.2/E4.5/E4.6 | See main runbook | Native process interruption, permission/consent, approved sync and policy |
| Playnite/MPRIS/Android | Not live certified | Appropriate installed OS/device or explicit BLOCKED |

Record PASS, FAIL, BLOCKED, NOT IMPLEMENTED, or NOT APPLICABLE per case and per layer.
For music, automatic delivery is implemented: open-Journal and separately authorized
browser-session background modes. Test same-provider contention, different-provider
independence, capture and host/data consent revocation, expired authorization,
interrupted stop, uncertain receipts, trusted session isolation, full browser exit.
Do not submit to a real account without explicit owner approval. For unsupported
devices and regional access, use legitimate alternatives or record BLOCKED.

## D. Return evidence and stop rules

Do not perform another full A-suite if exact-head CI is already green and the local
environment is constrained. Test the live gates sequentially. An automation timeout
is not a product failure, and a green fixture is not a live pass. For reproducible
failures preserve a before trace, implement a targeted regression-tested fix on
fix/e4-live-reader-capture, rebuild/reinstall and retest. Never merge, tag, publish,
force push, change credentials or fabricate approvals. Push scrubbed evidence only
to evidence/e4-dom-snapshots. Include source SHA, build identity, stage-level results,
full IDs, screenshots, timings and what remains blocked. Owner approves final release.
