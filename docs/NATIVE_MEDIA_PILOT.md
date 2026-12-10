# Native media observation pilot

Source-only foreground recorders, not the proposed standalone desktop app. They
do not install services, listen to IPC, submit scrobbles, scan processes, or
share credentials. Explicit single-player selection; browser names excluded.
Each recorder stops within one hour or 2 MiB. New file only. Observations
are instantaneous OS-reported metadata/timeline snapshots, not listening
coverage or qualified completion. Import separately in Journal.

Linux: install your distribution's playerctl, inspect `playerctl --list-all`,
choose an exact non-browser player name, and run:

```sh
python3 tools/native-media-mpris.py --player spotify --output native.jsonl --minutes 10 --allow-capture
```

Windows: use Windows PowerShell 5.1 and an exact known SourceAppUserModelId.
For a disposable test app with a verified ID:

```powershell
.\tools\native-media-gsmtc.ps1 -App '<verified SourceAppUserModelId>' -Output native.jsonl -Minutes 10 -AllowCapture
```

The Windows recorder tolerates up to 30 seconds of temporary loss of the
same explicitly selected app or transient snapshot errors, within the requested
capture window. It records nothing while the source is absent, stops on
ambiguity, and fails when zero eligible observations were recorded. It never
switches to another app. Use a fresh output file and a longer media fixture
with nonempty title and artist tags for acceptance; test interruption and
reappearance as separate OS snapshots, not as continuous listening coverage.

No automatic authorization, no policy bypass. Initial Windows Media Player
capture has been verified on a real player; full Windows recovery and Linux
MPRIS acceptance remain open. VLC exposed no GSMTC session in the audited
environment. Do not repeat that negative fixture as a positive capture test.
Windows recovery, MPRIS names, metadata changes, multi-session behavior,
pause/seek, suspend, UTF-8, output bounds and missing app require local tests.
Native file import and duplicate preview passed in installed Chromium CI;
the actual Windows-recorded file still needs a local UI import. These scripts are not release
installers and should not be represented as a complete native product.
The existing extension remains the sole browser writer. Future D0 requires
session-generation identity, event subscription, standalone store, pairing and
single-writer arbitration. macOS universal media observation remains unsupported.

References:
- https://learn.microsoft.com/en-us/uwp/api/windows.media.control.globalsystemmediatransportcontrolssessionmanager
- https://specifications.freedesktop.org/mpris/latest/Player_Interface.html
- https://github.com/altdesktop/playerctl

Local E4 evidence at d0f88ac confirms four valid Windows Media Player GSMTC snapshots; VLC exposed no GSMTC session on that machine. The reconnect case remains unverified. The recorder now refreshes its WinRT manager during a bounded recovery window and reports a recovery only after writing a valid snapshot. An absent or incomplete snapshot never contributes a row. Retest with the same exact app ID, a fresh output filename, and a measured absence shorter than 30 seconds; log timestamps and the recovery message. Import: open extension Options, choose Journal (or navigate to options.html#journal), expand “Native media observations · Windows / Linux pilot”, select the JSONL file and review the count before clicking “Import native observations”. Re-selecting the same file should preview zero new rows. These imports never generate provider jobs.

Recovery deadline is checked again after asynchronous snapshot reads, and whitespace-only titles
or artists are rejected before writing (the importer also rejects them). Empty JSONL is invalid
and now gives a visible import error. These are source-level boundary fixes; they do not establish
real WinRT reacquisition. For a measured test use the same player ID, a fresh output path and a
three-minute recording, with a second operator or manual actions on the same quiet machine.

## Hosted Windows acceptance

The Windows hosted gate now runs `tests/browser/native-gsmtc-ci.ps1` using Windows PowerShell 5.1. A real WinRT MediaPlayer publishes tagged SMTC metadata and timeline changes; the production recorder discovers the explicitly selected source through GSMTC, writes new UTF-8 JSONL, and the installed Chromium Journal imports that actual file, checks duplicate preview, and confirms no delivery jobs. The fixture publishes controlled metadata rather than playing audio, so it certifies the OS transport and import boundary only, not real music playback or physical-device reacquisition. A runner that cannot expose the fixture session fails rather than substituting a fabricated JSONL file. The recorder now also tolerates transient GetSessions failures within its existing 30-second recovery window. The WinRT bridge is shared by the recorder and fixture. References: https://learn.microsoft.com/en-us/windows/apps/develop/media-playback/system-media-transport-controls and https://learn.microsoft.com/en-us/uwp/api/windows.media.control.globalsystemmediatransportcontrolssession. Real player disappearance/reappearance and suspend remain local acceptance tasks.

## macOS Music pilot and Windows reconnection

The macOS recorder supports only the running Music application (`com.apple.Music`) through its public scripting dictionary. Run `python3 tools/native-media-music.py --output native.jsonl --minutes 10 --allow-capture` on a Mac, approve the normal Automation prompt, and import the file in Journal. It reads track metadata, playback status and position without launching Music, exporting persistent IDs, touching its library, or using private MediaRemote APIs. Universal macOS capture remains unsupported: MPNowPlayingInfoCenter publishes an application's own playback. Hosted macOS compiles the JXA probe and tests the observation contract; real Music playback and permission approval remain manual. Windows hosted acceptance now disposes and recreates the tagged WinRT publisher, verifies an absent interval and exact same-source recovery, and rejects missing recovery evidence. This remains an OS fixture, not physical player certification.
