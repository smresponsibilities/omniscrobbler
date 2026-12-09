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

No automatic authorization, no policy bypass. Neither OS recorder has been
certified on a real player. Windows WinRT bridge, MPRIS names, metadata changes,
multi-session behavior, pause/seek, suspend, UTF-8, output bounds, missing app,
and import deduplication require local tests. These scripts are not release
installers and should not be represented as a complete native product.
The existing extension remains the sole browser writer. Future D0 requires
session-generation identity, event subscription, standalone store, pairing and
single-writer arbitration. macOS universal media observation remains unsupported.

References:
- https://learn.microsoft.com/en-us/uwp/api/windows.media.control.globalsystemmediatransportcontrolssessionmanager
- https://specifications.freedesktop.org/mpris/latest/Player_Interface.html
- https://github.com/altdesktop/playerctl
