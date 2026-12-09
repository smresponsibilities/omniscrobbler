# Playnite 10 native game-stop pilot

This is a source-only PowerShell script extension and explicit JSONL import, not a signed
installer or native browser messaging integration. Playnite 11 is not supported by this
script (PowerShell extension support is being removed).

1. On a disposable Playnite 10 Windows installation, create a PowerShell extension with
   the installed Toolbox: `Toolbox.exe new PowerShellScript "OmniScrobbler sessions" "<folder>"`.
2. Keep the generated manifest; replace its generated module contents with
   `tools/playnite-session-capture.psm1`. Use Playnite's documented extension installation
   procedure and restart. Do not grant administrator access.
3. From Extensions, choose Enable OmniScrobbler local game sessions. The module records
   only future OnGameStopped events with a positive SDK ElapsedSeconds value.
4. Run a test game, stop it normally, and use Show OmniScrobbler session file path. Import
   that JSONL in Journal. Verify the game ID, stop timestamp and duration against Playnite.
5. Reimport the file (zero new sessions), disable capture, run/stop again (no new row).
   Clear browser import independently. Archive/delete the local source file yourself if
   desired; it is not automatically deleted or uploaded.

File: LocalApplicationData/OmniScrobbler-Playnite/sessions.jsonl. The module stops writing
at 2 MiB and does not scan processes, store installation paths or send network requests.
Rows contain local UUID, game UUID, title, SDK duration and event stop UTC timestamp.
No claims about foreground activity, game completion, crash recovery or play sessions
outside Playnite. An abrupt process/OS kill can lose a stop event.

SDK references:
- https://api.playnite.link/docs/tutorials/extensions/events.html
- https://api.playnite.link/docs/tutorials/extensions/scripting.html
- https://api.playnite.link/docs/api/Playnite.SDK.Events.OnGameStoppedEventArgs.html

Actual Windows/Playnite SDK execution is a local certification gate. Test start/stop,
manual stop, simultaneous games, capture disabled, malformed/duplicate exports, limits,
and uninstall. Playnite 11 needs a separately built and certified .NET plugin.
