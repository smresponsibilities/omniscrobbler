# Export Playnite cumulative library playtime

This is a read-only local snapshot, not a native capture integration. For Playnite versions
with Interactive SDK PowerShell, open Main menu → Extensions → Interactive SDK Powershell,
then run the following commands. They write only the fields needed by OmniScrobbler to your
Desktop. Review the file before importing it in Journal.

```powershell
$games = @($PlayniteApi.Database.Games | ForEach-Object {
    @{ id = $_.Id.ToString(); title = $_.Name; seconds = [long]$_.Playtime }
})
$snapshot = @{ version = 1; source = 'playnite'; games = $games }
$path = Join-Path ([Environment]::GetFolderPath('Desktop')) 'omniscrobbler-playnite.json'
$snapshot | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $path -Encoding UTF8
```

The SDK documents Playtime as seconds: https://api.playnite.link/docs/api/Playnite.SDK.Models.Game.html
The SDK scripting console is documented at https://api.playnite.link/docs/manual/features/scriptingSupport/scriptingSupportOverview.html.
PowerShell support changes in Playnite 11; use the applicable SDK, and do not assume a script
works in every version. No real Playnite installation has certified this exporter yet.
Import a v1 snapshot under 2 MiB, up to 5,000 games. Import replaces the old snapshot after
preview; it never manufactures dates or sessions from cumulative totals. No automatic sync,
filesystem access, launch commands or game installation paths are retained.
